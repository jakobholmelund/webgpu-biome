// What is changed in a made place by a hand, a link or a language model (lab/steer, lab/places/made/edits.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { FLORA_SPECIES, evalFloraSeason } from "webgpu-flora";
import { SHAPES } from "../lab/places/lakeWood.ts";
import { type Choice, LAYOUTS, type Plan, bouldersOf, compose, groundOf, pickFor } from "../lab/places/made/compose.ts";
import { FLOWERING, FLOWER_KINDS, FULL_GROWN, PLACE_WORDS, TREE_KINDS } from "../lab/places/made/edits.ts";
import { type Edit, type Words, guideOf, readEdit, schemaOf, spell, unspell } from "../lab/steer/words.ts";

const words: Words = PLACE_WORDS;
const edit = (e: Record<string, unknown>): Edit => { const read = readEdit(words, e); if ("why" in read) throw new Error(String(read.why)); return read as Edit; };
const why = (e: unknown) => { const read = readEdit(words, e); return "why" in read ? String(read.why) : ""; };
const seeds = Array.from({ length: 24 }, (_, i) => i + 1), picks = new Map(seeds.map((seed) => [seed, pickFor({ seed })]));
const plan = (seed: number, edits: Record<string, unknown>[] = [], more: Partial<Choice> = {}) => compose({ seed, ...more, edits: edits.map(edit) }, picks.get(seed)!);
const names = (p: Plan) => new Map(p.trees.map((t) => [t.id, `${t.x} ${t.z} ${t.shape} ${t.scale}`]));

test("what others send is read with care", () => {
  assert.deepEqual(edit({ do: "clearing", ahead: 12, right: "3" }), { do: "clearing", ahead: 12, right: 3, across: 20 });
  assert.deepEqual(edit({ do: "Trees", kind: "slim birch", ahead: 1e9, right: 0, count: 2.6 }), { do: "trees", kind: "slimBirch", ahead: 170, right: 0, count: 3, across: 10 });
  for (const bad of [null, 7, "clearing", [], {}, { do: "constructor" }, { do: "__proto__" }, { do: "clearing" }, { do: "clearing", ahead: "x", right: 0 }, { do: "clearing", ahead: NaN, right: 0 }, { do: "clearing", ahead: 1, right: 1, wide: 3 }, { do: "trees", kind: "toString", ahead: 1, right: 1 }, { do: "remove", id: "<b>" }, { do: "remove", id: "a".repeat(99) }, { do: "path", points: [[1, 2, 3]] }, { do: "path", points: Array(40).fill([1, 1]) }]) assert.ok(why(bad), JSON.stringify(bad));
  assert.match(why({ do: "clearing", ahead: 1, right: 1, wide: 3 }), /takes no "wide"; it takes ahead, right or across/);
});

test("an edit comes back from a link as it went in", () => {
  const all = [{ do: "trees", kind: "birch", ahead: 20, right: -8, count: 6 }, { do: "clearing", ahead: 0, right: 0 }, { do: "path", points: [[2, 0], [30.5, -4]] }, { do: "path" }, { do: "sky", mist: 0.7 }, { do: "light", from: -40 }, { do: "stone", ahead: 9, right: 4, size: 2 }, { do: "remove", id: "w3817" }].map(edit);
  for (const e of all) assert.deepEqual(unspell(words, spell(words, e)), e, spell(words, e));
  assert.equal(spell(words, all[0]), "trees,birch,20,-8,6");
  assert.ok("why" in unspell(words, "trees,birch,20,-8,6,10,1,1,1"));
});

test("the guide and the schema name every edit and all it takes", () => {
  const guide = guideOf(words), schema = JSON.stringify(schemaOf(words));
  for (const [name, { args }] of Object.entries(words)) for (const k of [name, ...Object.keys(args)]) { assert.ok(guide.includes(`${k}:`)); assert.ok(schema.includes(`"${k}"`)); }
  assert.ok(guide.length < 7500, `${guide.length} characters`);
});

test("more wood is more trees, and the same place", () => {
  for (const seed of seeds) {
    const thin = plan(seed, [], { wood: 0.1 }), usual = plan(seed), thick = plan(seed, [], { wood: 0.9 });
    assert.ok(thin.trees.length < usual.trees.length && usual.trees.length < thick.trees.length, `seed ${seed}: ${thin.trees.length}, ${usual.trees.length}, ${thick.trees.length} trees`);
    for (const k of ["stand", "peaks", "water", "swells"] as const) assert.deepEqual(thin[k], thick[k]);
  }
});

test("a change is made where it was asked for, and moves nothing else", () => {
  for (const seed of seeds) {
    const before = plan(seed), was = names(before), g = groundOf(before), [cx, cz] = g.at(34, 12);
    const after = plan(seed, [{ do: "clearing", ahead: 34, right: 12, across: 30 }, { do: "trees", kind: "birch", ahead: 34, right: 12, count: 5, across: 14 }]), now = names(after);
    for (const [id, tree] of now) if (!id.startsWith("t")) assert.equal(tree, was.get(id), `seed ${seed}: ${id} moved`);
    for (const t of before.trees) { const d = Math.hypot(t.x - cx, t.z - cz); assert.equal(now.has(t.id), d >= 15, `seed ${seed}: ${t.id} at ${d.toFixed(1)} m`); }
    // (Where they would grow into one another they stand a little wider, and the answer says so.)
    const wide = Number(/; (\d+) m across/.exec(after.became[1].says)?.[1] ?? 14);
    assert.ok(wide <= 34, after.became[1].says);
    for (const t of after.trees.filter((t) => t.id.startsWith("t"))) { assert.ok(Math.hypot(t.x - cx, t.z - cz) <= wide / 2 + 0.51); assert.ok(g.inland(t.x, t.z) > 0.7 && g.pathAt(t.x, t.z) < -0.8); assert.equal(SHAPES[t.shape].id, "birchTall"); }
    assert.equal(after.became.length, 2);
    assert.ok(after.became.every((b) => b.says.length > 5));
    for (const k of ["peaks", "path", "stones", "heads", "drift", "sun"] as const) assert.deepEqual(after[k], before[k]);
  }
});

test("nothing is planted in the water, and it is said where it could be", () => {
  let wet = 0;
  for (const seed of seeds) {
    const p = plan(seed, [{ do: "trees", kind: "pine", ahead: 90, right: 0 }]), g = groundOf(p), [x, z] = g.at(90, 0);
    if (g.inland(x, z) > 0) continue;
    wet++;
    assert.equal(p.became[0].done, false);
    assert.match(p.became[0].says, /in the water/);
    const at = /ahead (-?\d+), right (-?\d+)/.exec(p.became[0].says);
    if (at) assert.ok(plan(seed, [{ do: "clearing", ahead: +at[1], right: +at[2], across: 6 }, { do: "trees", kind: "pine", ahead: +at[1], right: +at[2] }]).became[1].done || g.inland(...g.at(+at[1], +at[2])) > -0.6, `seed ${seed}: ${p.became[0].says}`);
  }
  assert.ok(wet > 8, `${wet} of 24 have water 90 m ahead`);
});

test("a spot that a refusal names is a good one", () => {
  let named = 0;
  for (const seed of [1, 2, 3, 8, 14]) for (const [ahead, right] of [[-15, 24], [10, 8], [35, -24], [60, 0]]) for (const e of [{ do: "trees", kind: "birch", ahead, right }, { do: "stone", ahead, right, size: 2 }, { do: "hill", ahead, right }, { do: "start", ahead, right }, { do: "flowers", kind: "lupin", ahead, right, across: 6 }]) {
    const [first] = plan(seed, [e]).became, at = first.done ? null : /ahead (-?\d+), right (-?\d+)/.exec(first.says);
    if (!at) continue;
    named++;
    const [again] = plan(seed, [{ ...e, ahead: +at[1], right: +at[2] }]).became;
    assert.ok(again.done, `seed ${seed}, ${e.do} at ${ahead},${right}: ${first.says}; there: ${again.says}`);
  }
  assert.ok(named > 20, `${named}`);
});

test("hills on one spot add up to one that can still be walked, and the path elsewhere stays", () => {
  for (const seed of [4, 5, 7, 11]) {
    const flat = plan(seed), many = plan(seed, Array.from({ length: 30 }, () => ({ do: "hill", ahead: -30, right: 12, high: 16, across: 120 }))), g = groundOf(many), [cx, cz] = g.at(-30, 12);
    assert.ok(g.heightAt(cx, cz) - groundOf(flat).heightAt(cx, cz) <= 16.1);
    for (let i = 0; i < 3000; i++) { const x = cx + ((i * 73.13) % 120) - 60, z = cz + ((i * 41.71) % 120) - 60, y = g.heightAt(x, z), falls = 10 * Math.hypot(g.heightAt(x + 0.1, z) - y, g.heightAt(x, z + 0.1) - y); assert.ok(falls < 0.8, `seed ${seed}: it falls ${falls.toFixed(2)}`); }
    const one = plan(seed, [{ do: "hill", ahead: 40, right: -25, high: 5, across: 44 }]), [hx, hz] = groundOf(one).at(40, -25);
    for (const [x, z] of one.path) assert.ok(Math.hypot(x - hx, z - hz) < 44 || Math.min(...flat.path.map(([a, b]) => Math.hypot(x - a, z - b))) < 3, `seed ${seed}: the path has moved at ${x.toFixed(0)},${z.toFixed(0)}`);
  }
});

test("what the guide says of trees and flowers is so", () => {
  for (const [kind, high] of Object.entries(FULL_GROWN)) assert.equal(SHAPES[SHAPES.findIndex((s) => s.id === TREE_KINDS[kind as keyof typeof TREE_KINDS])].height, high, kind);
  const out = (id: string, day: number) => { const { bloom, scale } = evalFloraSeason(FLORA_SPECIES[id as keyof typeof FLORA_SPECIES].season, day); return bloom * scale > 0.4; };
  for (const [kind, ids] of Object.entries(FLOWER_KINDS)) if (kind !== "any" && kind !== "fern") for (const id of ids) {
    for (const day of FLOWERING) assert.ok(out(id, day), `${kind} on day ${day}`);
    // (Bilberry goes on a week longer.)
    if (kind !== "bilberry") for (const day of [FLOWERING[0] - 1, FLOWERING[1] + 1]) assert.ok(!out(id, day), `${kind} on day ${day}`);
  }
  assert.match(plan(7, [{ do: "light", day: 250 }, { do: "flowers", kind: "lupin", ahead: 8, right: 3 }]).became[1].says, /not in flower on 7 September/);
});

test("a stone of the shore goes by its name, and only that one", () => {
  const before = plan(7), all = bouldersOf(before, groundOf(before)), [one] = all, after = plan(7, [{ do: "remove", id: one.name }]);
  assert.ok(after.became[0].done);
  assert.deepEqual(bouldersOf(after, groundOf(after)), all.slice(1));
});

test("a visitor can stand wherever a place opens, whatever was changed", () => {
  const much = [{ do: "hill", ahead: 30, right: 20, high: 8, across: 50 }, { do: "trees", kind: "spruce", ahead: 3, right: 0, count: 20, across: 40 }, { do: "stone", ahead: 6, right: -3, size: 2 }, { do: "path", points: [[-40, 0], [10, 10], [30, -20]] }, { do: "start", ahead: 14, right: 6, toward: 40 }, { do: "shore", ahead: 34 }, { do: "flowers", kind: "poppy", ahead: 10, right: 0 }, { do: "light", hour: 6.2, day: 258, from: 60 }, { do: "sky", clouds: 0.1, mist: 0.8 }];
  for (const seed of seeds) {
    const p = plan(seed, much), g = groundOf(p);
    assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
    assert.equal(p.became.length, much.length);
    assert.ok(p.views.length >= 1);
    for (const [x, z] of p.views) { assert.ok(g.inland(x, z) > 0.3, `seed ${seed}: a view in the water`); assert.ok(p.trees.every((t) => Math.hypot(t.x - x, t.z - z) > SHAPES[t.shape].trunkRadius * t.scale + 0.3), `seed ${seed} (${p.layout}): a view in a trunk`); }
    for (const t of p.trees) assert.ok(g.inland(t.x, t.z) > 0.5 && g.pathAt(t.x, t.z) < -0.7, `seed ${seed} (${p.layout}): ${t.id} stands in water or on the path`);
    assert.equal(p.sun.clock, 6.2);
    for (let i = 0; i < 700; i++) { const x = ((i * 73.13) % 340) - 170, z = ((i * 41.71) % 340) - 170, y = g.heightAt(x, z), fall = 10 * Math.hypot(g.heightAt(x + 0.1, z) - y, g.heightAt(x, z + 0.1) - y); assert.ok(fall < 1, `seed ${seed} (${p.layout}): the land falls ${fall.toFixed(2)} in 1 at ${x.toFixed(0)}, ${z.toFixed(0)}`); }
  }
});

test("each layout says what it cannot do", () => {
  const cannot = LAYOUTS.filter((layout) => !compose({ seed: 5, layout, edits: [edit({ do: "shore", ahead: 40 })] }).became[0].done);
  assert.deepEqual(cannot, ["shore", "stream", "edge"]);
});
