// The trees a person keeps in the studio and plants in a made place (lab/studio/kept.ts, lab/places/made/own.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { cookTrees, packCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { valleyLand } from "../lab/places/lake.ts";
import { SCANS, SHAPES } from "../lab/places/lakeWood.ts";
import { changed, wordsWith } from "../lab/places/made/bench.ts";
import { MOST_OWN, type Plan, groundOf, ownTree, shapesOf } from "../lab/places/made/compose.ts";
import { type Chosen, chosenIn, layValley, planOf, valleyOf, wordsFor } from "../lab/places/made/mountain.ts";
import { kindOf, tell } from "../lab/places/made/tell.ts";
import { WOODS } from "../lab/places/made/woods.ts";
import { clad } from "../lab/places/made/woodsLand.ts";
import { type Edit, guideOf, readEdit } from "../lab/steer/words.ts";
import { type Known, STUDIO_WORDS, type StudioState, apply, editsOf, fresh, hashOf, recipeOf, treeIn, wordOf } from "../lab/studio/edits.ts";
import { growTree } from "../lab/studio/grow.ts";
import { type Kept, LONGEST_RECIPE, SHELF, changeShelf, freeName, isKept, readShelf, valleyWith } from "../lab/studio/kept.ts";
import { limbsOf, worked } from "../lab/studio/limbs.ts";
import { THINGS, TREES } from "../lab/studio/words.ts";

const none: Known = () => undefined;
const at = (state: StudioState, ...edits: Record<string, unknown>[]) => apply(state, edits.map((e) => { const read = readEdit(STUDIO_WORDS, e); if ("why" in read) throw new Error(String(read.why)); return read as Edit; }), none);
const tree = (id: string, ...edits: Record<string, unknown>[]) => { const { state, became } = at(fresh({ kind: "tree", id }), ...edits); assert.ok(became.every((b) => b.done), JSON.stringify(became)); return state; };
const oak = tree("Oak", { do: "age", to: 0.7 }, { do: "lean", by: 14, toward: 90 }, { do: "leaves", much: 0.8 });
const place = (state: Chosen, shelf: readonly Kept[], ...edits: Record<string, unknown>[]) => changed(state, edits.map((e) => { const read = readEdit(wordsWith([...shelf, ...(state.own ?? [])].map((k) => k.name)), e); if ("why" in read) throw new Error(String(read.why)); return read as Edit; }), shelf);
const seven = chosenIn(new URLSearchParams("seed=7"));
const own = (p: Plan, name: string) => p.trees.filter((t) => kindOf(t.shape, p) === name);

test("a tree's recipe is all that is done to it, in a line, and gives it back", () => {
  const recipe = recipeOf(oak);
  assert.equal(recipe, "Oak/1/age,0.7/lean,14/leaves,0.8");
  assert.ok(isKept({ name: "windy", recipe }));
  assert.deepEqual(treeIn(recipe)!.tree, oak.tree);
  // Neither the day nor the light is any of it.
  assert.equal(recipeOf(at(oak, { do: "day", to: 290 }, { do: "wind", to: 0.5 }).state), recipe);
  for (const t of THINGS.tree) { const s = fresh(t, 12); assert.equal(recipeOf(s), `${wordOf(t.name)}/12`); assert.deepEqual([treeIn(recipeOf(s))!.id, treeIn(recipeOf(s))!.seed], [t.id, 12]); }
  for (const bad of ["", "Oak", "Oak/0", "Oak/x", "Baobab/1", "poppy/1", "__proto__/1", "Oak/1e9"]) assert.equal(treeIn(bad), null, bad);
  // What is not of a tree, or no sense, is not taken from it.
  assert.deepEqual(treeIn("Oak/1/day,300/keep,x/wind,1/nonsense/age,0.7")!.tree, tree("Oak", { do: "age", to: 0.7 }).tree);
  assert.equal(treeIn("Oak/1/day,300")!.day, fresh({ kind: "tree", id: "Oak" }).day);
});

test("in the studio a tree is kept, brought back and forgotten, and what cannot be is said", () => {
  const { state, became } = at(oak, { do: "keep", name: "windy" });
  assert.match(became[0].says, /^Kept as windy\. .*kind "windy"/);
  assert.deepEqual(state.shelf, [{ name: "windy", recipe: recipeOf(oak) }]);
  assert.equal(hashOf(state), hashOf(oak));
  assert.deepEqual(editsOf(state), editsOf(oak));
  // It lies there whatever stands on the table next.
  const birch = at(state, { do: "pick", name: "Silver birch" }).state;
  assert.deepEqual(birch.shelf, state.shelf);
  const back = at(birch, { do: "bring", name: "WINDY" });
  assert.deepEqual([back.state.id, back.state.seed, back.state.tree, back.state.shelf], ["Oak", 1, oak.tree, state.shelf]);
  const why = (s: StudioState, e: Record<string, unknown>) => { const { state: after, became: [b] } = at(s, e); assert.equal(b.done, false); assert.equal(after, s); return b.says; };
  assert.match(why(state, { do: "keep", name: "windy" }), /kept already/);
  assert.match(why(oak, { do: "keep", name: "Birch" }), /of its own/);
  assert.match(why(oak, { do: "keep", name: "wind_y" }), /one word of letters and digits/);
  assert.match(why(fresh({ kind: "rock", id: "boulderRugged" }), { do: "keep", name: "windy" }), /only trees/);
  assert.match(why(state, { do: "bring", name: "calm" }), /there are windy/);
  assert.match(why(oak, { do: "forget", name: "calm" }), /no tree has been kept/);
  assert.deepEqual(at(state, { do: "forget", name: "windy" }).state.shelf, []);
  // The same name again takes the place of the first; a full shelf takes no more.
  const other = at(birch, { do: "keep", name: "Windy" }).state;
  assert.deepEqual(other.shelf, [{ name: "Windy", recipe: "SilverBirch/1" }]);
  let full = oak;
  for (let i = 0; i < SHELF; i++) full = at(full, { do: "keep", name: freeName(full.shelf ?? [], "Oak") }).state;
  assert.deepEqual([full.shelf!.length, full.shelf![0].name, full.shelf![11].name], [SHELF, "myOak", "myOak12"]);
  assert.match(why(full, { do: "keep", name: "more" }), /the shelf is full/);
});

test("the shelf in the browser takes only what changed, and nothing that is no tree", () => {
  const box = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) } });
  const a = { name: "a1", recipe: "Oak/1" }, b = { name: "b1", recipe: "Oak/2" }, c = { name: "c1", recipe: "Oak/3" };
  assert.deepEqual(readShelf(), []);
  assert.ok(changeShelf([], [a]));
  // (Another tab has laid b on it since.)
  changeShelf([], [b]);
  changeShelf([a], [a, c]);
  assert.deepEqual(readShelf(), [a, b, c]);
  changeShelf([a, c], [c]);
  assert.deepEqual(readShelf(), [b, c]);
  box.set("biome-kept-trees", JSON.stringify([b, { name: "x", recipe: "<img src=x>" }, { name: "birch", recipe: "Oak/1" }, null, 7, { name: "y", recipe: `Oak/1/${"a".repeat(LONGEST_RECIPE)}` }]));
  assert.deepEqual(readShelf(), [b]);
  box.set("biome-kept-trees", "{");
  assert.deepEqual(readShelf(), []);
  delete (globalThis as { localStorage?: unknown }).localStorage;
  assert.equal(changeShelf([], [a]), false);
});

test("a kept tree is planted by its name, as it was made, and goes into the address", () => {
  const shelf = [{ name: "windy", recipe: recipeOf(oak) }], { state, became } = place(seven, shelf, { do: "trees", kind: "Windy", ahead: 30, right: -6 }), p = planOf(state), [one] = own(p, "windy"), g = groundOf(p);
  assert.ok(became[0].done, became[0].says);
  assert.equal(own(p, "windy").length, 1);
  assert.deepEqual([one.scale, shapesOf(p)[one.shape].height, shapesOf(p)[one.shape].id], [1, oak.tree!.shape.height, `own:${shelf[0].recipe}`]);
  assert.ok(Math.abs(g.ahead(one.x, one.z) - 30) < 0.01 && Math.abs(g.aside(one.x, one.z) + 6) < 0.01);
  // Its front is seen from where the place opens: a tree's front is its +z, turned by its yaw.
  const [vx, vz] = p.views[0], far = Math.hypot(vx - one.x, vz - one.z);
  assert.ok((Math.sin(one.yaw) * (vx - one.x) + Math.cos(one.yaw) * (vz - one.z)) / far > 0.9999);
  const side = own(planOf(place(seven, shelf, { do: "trees", kind: "windy", ahead: 30, right: -6, turn: 90 }).state), "windy")[0];
  assert.ok((Math.sin(side.yaw + Math.PI / 2) * (vx - one.x) + Math.cos(side.yaw + Math.PI / 2) * (vz - one.z)) / far > 0.9999);
  // The address has it whole: whoever opens it needs no shelf.
  const words = wordsFor(state), there = chosenIn(new URLSearchParams(words));
  assert.equal(words, "seed=7&tree=windy:Oak/1/age,0.7/lean,14/leaves,0.8&edit=trees,windy,30,-6");
  assert.deepEqual(planOf(there), p);
  assert.equal(wordsFor(there), words);
  assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
  // The way there from the studio leads to a meadow with room for the largest.
  for (const t of THINGS.tree) { const k = { name: "mine", recipe: `${wordOf(t.name)}/1/age,1.3` }, there = planOf(chosenIn(new URLSearchParams(valleyWith(k).split("?")[1]))); assert.deepEqual([there.became, own(there, "mine").length], [[{ done: true, says: there.became[0].says }], 1], t.name); }
  // All else is as it was.
  const before = planOf(seven), was = new Set(p.trees.map((t) => t.id));
  assert.ok(before.trees.filter((t) => !was.has(t.id)).every((t) => Math.hypot(t.x - one.x, t.z - one.z) < 12));
  assert.deepEqual({ ...p, trees: 0, own: 0, edits: 0, became: 0, views: 0 }, { ...before, trees: 0, own: 0, edits: 0, became: 0, views: 0 });
  // And the land is laid out round it: its trunk is walked round, and the shade under its crown is known.
  const laid = layValley(p);
  assert.ok(laid.posts.some((t) => Math.hypot(t.x - one.x, t.z - one.z) < 0.01));
  assert.equal(laid.among!.length, laid.stand.length);
});

test("a kept tree stands in every wood, and is asked for its colours like the others", () => {
  for (const woods of WOODS) {
    const there = chosenIn(new URLSearchParams(`seed=7&woods=${woods}`)), { state, became } = place(there, [{ name: "windy", recipe: recipeOf(oak) }], { do: "trees", kind: "windy", ahead: 30, right: -6 }), p = planOf(state);
    assert.ok(became[0].done, `${woods}: ${became[0].says}`);
    const laid = layValley(p), [one] = own(p, "windy"), stands = laid.stand.find((t) => t.x === one.x && t.z === one.z)!, valley = valleyOf(p, groundOf(p, true)), { trees } = clad(p, valley, valleyLand(valley, () => 0, undefined, laid.stand));
    assert.ok(Number.isFinite(stands.y), woods);
    for (const says of [trees!.castOf?.(stands), trees!.tintOf?.(stands, 280)]) assert.ok(!says || (says.length === 3 && says.every(Number.isFinite)), woods);
  }
});

test("the shelf's own is planted anew, what no edit plants is let go, and an address cannot ask for too much", () => {
  const old = [{ name: "windy", recipe: "Oak/1/lean,9" }], now = [{ name: "windy", recipe: "Oak/1/lean,20" }], one = place(seven, old, { do: "trees", kind: "windy", ahead: 30, right: -6 }).state;
  assert.deepEqual(one.own, old);
  // A change of something else leaves it as it was kept then; planting it again brings the new one.
  assert.deepEqual(place(one, now, { do: "sky", clouds: 0.2 }).state.own, old);
  const two = place(one, now, { do: "trees", kind: "windy", ahead: 32, right: 14 });
  assert.deepEqual(two.state.own, now);
  assert.match(two.became[0].says, /the older ones of that name are now so too/);
  // Off the shelf it can still be planted where it stands already, and nowhere else.
  assert.ok(place(one, [], { do: "trees", kind: "windy", ahead: 32, right: 14 }).became[0].done);
  assert.throws(() => place(seven, [], { do: "trees", kind: "windy", ahead: 32, right: 14 }), /"kind" of trees is spruce/);
  assert.equal(place(one, old, { do: "place", seed: 8 }).state.own, undefined);
  assert.ok(!wordsFor({ ...one, edits: [] }).includes("tree="));
  // However its name is written, it is one tree under one name: the last one kept.
  const loud = [{ name: "WINDY", recipe: "Oak/1/lean,20" }], three = place(one, loud, { do: "trees", kind: "windy", ahead: 32, right: 14 });
  assert.deepEqual(three.state.own, loud);
  assert.deepEqual(three.state.edits.map((e) => e.kind), ["WINDY", "WINDY"]);
  assert.equal(own(planOf(three.state), "WINDY").length, 2);
  // Six kinds, 600 trees.
  const many = Array.from({ length: 8 }, (_, i) => ({ name: `t${i}`, recipe: `Oak/${i + 1}` })), planted = place(seven, many, ...many.map((k, i) => ({ do: "trees", kind: k.name, ahead: 16 + 9 * (i % 3), right: 9 * i - 30, count: 2 })));
  assert.equal(planOf(planted.state).own.length, planted.became.filter((b) => b.done).length);
  assert.ok(planted.became.some((b) => /at most 6 kinds/.test(b.says)));
  let crowd = seven;
  for (let i = 0; i < 14; i++) crowd = place(crowd, many, { do: "trees", kind: "t0", ahead: 20 + i * 9, right: (i % 2) * 40 - 20, count: 60, across: 60, size: 0.3 }).state;
  assert.ok(own(planOf(crowd), "t0").length <= MOST_OWN.trees);
  const sent = chosenIn(new URLSearchParams(`seed=7&${many.map((k) => `tree=${k.name}:${k.recipe}`).join("&")}&tree=evil:<script>&tree=birch:Oak/1&tree=t0:Oak/99&edit=trees,evil,9,0&edit=trees,t0,30,-6&edit=trees,t7,30,-6`));
  assert.deepEqual([sent.own!.length, sent.own![0].recipe, sent.edits.length], [MOST_OWN.kinds, "Oak/1", 1]);
});

test("what is told of a place names them, and stays short", () => {
  const shelf = Array.from({ length: SHELF }, (_, i) => ({ name: `anOakWithALongName${i % 10}${i > 9 ? "b" : ""}`, recipe: `Oak/${i + 1}/lean,12` })), names = shelf.map((k) => k.name);
  const { state } = place(seven, shelf, ...shelf.slice(0, 6).flatMap((k, i) => [{ do: "trees", kind: k.name, ahead: 14 + 8 * i, right: 12 - 9 * i, count: 3 }, { do: "flowers", kind: "lupin", ahead: 14 + 8 * i, right: 12 - 9 * i }])), p = planOf(state), said = tell(p, groundOf(p), 60, undefined, undefined, names);
  assert.ok(said.length <= 2500, `${said.length} characters`);
  assert.match(said, /can be planted: anOakWithALongName0, /);
  assert.match(said, new RegExp(`\\d ${own(p, names[1]).length ? names[1] : names[0]}`));
  assert.ok(guideOf(wordsWith(names)).length < 9000);
  assert.ok(!tell(p, groundOf(p)).includes("can be planted"));
});

test("the tree that stands in a place is the one that stood on the table", async () => {
  const birch = tree("Silver birch", { do: "age", to: 0.3 }, { do: "limbs", rise: 6 }, { do: "clear", to: 2.6 }), recipe = recipeOf(birch), { shape, work } = birch.tree!;
  const grown = await growTree({ id: birch.id, seed: birch.seed, shape, pack: [] }), stands = worked(grown, limbsOf(grown), work).tree, again = treeIn(recipe)!, second = worked(grown, limbsOf(grown), again.tree!.work).tree;
  assert.deepEqual(second.cambium!.twigs.x, stands.cambium!.twigs.x);
  // Baked as the place's worker bakes it, sent and opened, it has the same wood and twigs, and the size it is planted by.
  const kind = TREES.find((t) => t.name === birch.id)!, own = ownTree({ name: "young", recipe })!.shape;
  const pack = unpackCookedTrees(packCookedTrees(cookTrees({ look: "real", growthModel: "cambium", species: [kind], trees: [], scans: SCANS, shapes: [{ ...own, species: 0 }], grow: () => ({ ...stands, species: kind }) } as Parameters<typeof cookTrees>[0], { includeGeometry: false }))), { grown: baked } = pack.variants[0];
  assert.equal(pack.variants.length, 1);
  assert.equal(baked.cambium!.twigs.count, stands.cambium!.twigs.count);
  assert.ok(stands.cambium!.twigs.count < grown.cambium!.twigs.count);
  assert.equal(baked.skeleton.count, stands.skeleton.count);
  for (const k of ["height", "crownRadius", "crownBase", "trunkRadius"] as const) assert.ok(Math.abs(baked.size[k] - own[k]) < 0.02 * own[k] + 0.01, `${k}: ${baked.size[k]} and ${own[k]}`);
  assert.ok(SHAPES.every((s) => s.id !== own.id));
});
