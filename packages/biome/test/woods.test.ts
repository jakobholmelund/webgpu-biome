// The woods a made place can stand in (lab/places/made/woods.ts): the number's land with other trees on it, each set true
// to itself and to its pack.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { FLORA_SPECIES } from "webgpu-flora";
import { ALL_SPECIES, openCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { seasonOn } from "../lab/grove/hours.ts";
import { SHAPES as GROVE } from "../lab/grove/layout.ts";
import { type Plan, LAYOUTS, WOODS_FROM, compose, groundOf, pickFor, planFor, shapesOf, woodsFor } from "../lab/places/made/compose.ts";
import { changed, wordsWith } from "../lab/places/made/bench.ts";
import { choiceIn, chosenIn, placeOf, planOf, wordsFor as addressOf } from "../lab/places/made/mountain.ts";
import { kindOf, tell } from "../lab/places/made/tell.ts";
import { MONTH, PARTS, SEASONS, WOODS, WOOD_SETS, dayOf, farTree, kindsIn, monthOf, plantsOf, sayOf, woodsOf, wordsFor } from "../lab/places/made/woods.ts";
import { groundsFor } from "../lab/places/made/woodsLand.ts";
import { type Edit, type Words, readEdit } from "../lab/steer/words.ts";
import { notAName } from "../lab/studio/kept.ts";
import { SHAPES as STUDIO } from "../lab/studio/wood.ts";
import { OPENS, addressOf as opened } from "../tools/steer-link.ts";

const NUMBERS = Array.from({ length: 24 }, (_, i) => i + 1), picks = NUMBERS.map((seed) => pickFor({ seed }));
const plans = WOOD_SETS.map((set) => ({ set, of: NUMBERS.map((seed, i) => compose({ seed, woods: set.name }, picks[i])) })), all = plans.flatMap(({ of }) => of), own = NUMBERS.map((seed, i) => compose({ seed }, picks[i]));
const called = (p: Plan) => `${p.woods} ${p.seed} (${p.layout})`;

test("the same number in the same woods is the same place, and plain data", () => {
  for (const { name } of WOOD_SETS) {
    const p = planFor({ seed: 7, woods: name });
    assert.deepEqual(planFor({ seed: 7, woods: name }), p);
    assert.deepEqual(JSON.parse(JSON.stringify(p)), p);
    assert.equal(p.woods, name);
  }
  for (const p of all) assert.ok(p.trees.every((t) => [t.x, t.z, t.scale, t.yaw].every(Number.isFinite)), called(p));
});

test("without other woods a place is what it was, and says nothing of them", () => {
  for (const [i, p] of own.entries()) {
    assert.ok(!("woods" in p), `seed ${p.seed}`);
    assert.deepEqual(compose({ seed: p.seed, woods: "mountain" }, picks[i]), p);
  }
});

test("other woods stand on the number's own land, by its water and its path, before its own mountains", () => {
  for (const { of } of plans) for (const [i, p] of of.entries()) {
    const was = own[i];
    assert.deepEqual([p.layout, p.stand, p.path, p.water, p.range, p.views[0]], [was.layout, was.stand, was.path, was.water, was.range, was.views[0]], called(p));
  }
});

test("one stands dry, and no tree stands in the water, on the path or where one stands", () => {
  for (const p of all) {
    const g = groundOf(p), shapes = shapesOf(p);
    assert.ok(p.trees.length <= 860 && p.trees.length > 120, `${called(p)}: ${p.trees.length} trees`);
    for (const [x, z] of p.views) {
      assert.ok(g.inland(x, z) > 0.4, `${called(p)}: a view stands in the water`);
      assert.ok(p.trees.every((t) => Math.hypot(t.x - x, t.z - z) > shapes[t.shape].trunkRadius * t.scale + 0.3), `${called(p)}: a view stands in a trunk`);
    }
    for (const t of p.trees) assert.ok(g.inland(t.x, t.z) > 0.8 && g.pathAt(t.x, t.z) < -0.8, `${called(p)}: a tree at ${t.x.toFixed(1)}, ${t.z.toFixed(1)}`);
  }
});

test("a set's own trees stand there and no others, more than one form of what fills the wood", () => {
  for (const { set, of } of plans) {
    for (const p of of) assert.ok(p.trees.every((t) => set.shapes[t.shape] && PARTS.some((part) => set.parts[part].includes(t.shape))), called(p));
    const main = of.flatMap((p) => p.trees).filter((t) => set.parts.tall.includes(t.shape)), forms = new Set(main.map((t) => t.shape));
    assert.equal(forms.size, new Set(set.parts.tall).size, `${set.name}: ${forms.size} forms of its main tree`);
    for (let i = 0; i < 400; i++) {
      const low = farTree(set, set.far.from - 40, i / 400, (i * 0.61) % 1, 0), high = farTree(set, set.far.to + 40, i / 400, (i * 0.61) % 1, 0);
      assert.ok(set.far.low.includes(low) && set.far.high.includes(high), set.name);
    }
  }
});

test("each part is known by its first shape, and each shape is a tree of the libraries at the size it was grown", () => {
  const studio = new Map(STUDIO.map((s) => [s.id, s])), grove = new Map(GROVE.map((s) => [s.id, s]));
  for (const set of WOOD_SETS) {
    assert.equal(new Set(PARTS.map((p) => set.parts[p][0])).size, PARTS.length, `${set.name}: two parts begin with one shape`);
    assert.equal(new Set(set.shapes.map((s) => s.id)).size, set.shapes.length);
    for (const name of set.species) assert.ok(ALL_SPECIES.some((s) => s.name === name), `${set.name}: no species "${name}"`);
    // (Baked under one name and in one cache: a shape that has its name from elsewhere has to be the same tree.)
    for (const { species, ...s } of set.shapes) for (const from of [studio.get(s.id), grove.get(s.id)]) if (from) { const { species: _, ...was } = from; assert.deepEqual({ ideal: 1, ...s }, { ideal: 1, ...was }, `${set.name}: ${s.id}`); }
  }
});

for (const set of WOOD_SETS) for (const folder of ["", "small/"]) {
  const file = resolve(import.meta.dirname, `../public/grove/${folder}${set.name}.ctrees`);
  test(`the pack ${folder}${set.name}.ctrees has the set's shapes, in their order`, { skip: !existsSync(file) && "not baked here: node tools/cook-grove.mjs --place woods" }, async () => {
    const { variants } = unpackCookedTrees(await openCookedTrees(new Uint8Array(readFileSync(file))));
    // (By what each tree says of itself: a pack in another order would plant the right places with the wrong trees.)
    assert.deepEqual(variants.map(({ speciesName, card }) => [speciesName, card.seed]), set.shapes.map(({ species, seed }) => [set.species[species], seed]), "node tools/cook-grove.mjs --place woods");
  });
}

test("the seasons lie in their months and in the set's year", () => {
  for (const set of WOOD_SETS) {
    const share = Object.values(set.seasons).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(share - 1) < 1e-9, `${set.name}: its seasons come to ${share}`);
    for (const season of Object.keys(set.seasons) as (keyof typeof set.seasons)[]) for (const luck of [0, 0.5, 1]) {
      const day = dayOf(season, luck, set);
      assert.equal(monthOf(day), MONTH[season], `${set.name}: day ${day}`);
      assert.ok(day >= set.year[0] && day <= set.year[1], `${set.name}: day ${day} is not in its year`);
    }
  }
  assert.equal(new Set(plans.find(({ set }) => set.name === "larch")!.of.map((p) => p.sun.date)).size > 3, true);
});

test("asked for a season, every set has it, and its sun is up", () => {
  for (const { name } of WOOD_SETS) for (const season of SEASONS) {
    const p = compose({ seed: 8, woods: name, season }), place = placeOf(p, async () => { throw new Error("unused"); });
    assert.equal(monthOf(p.sun.date), MONTH[season], `${name} ${season}`);
    assert.ok(place.says.includes(MONTH[season]), place.says);
    assert.ok(p.sun.date >= place.year[0] && p.sun.date <= place.year[1], `${name} ${season}: day ${p.sun.date}`);
    assert.ok(seasonOn(p.sun.date).turned >= 0);
  }
});

test("its flowers are plants there are, and its grounds are its own", () => {
  const files = new Set<string>();
  for (const set of WOOD_SETS) {
    for (const lead of Object.values(set.leads)) for (const [id, much] of Object.entries(lead)) assert.ok(id in FLORA_SPECIES && much > 0 && much <= 1, `${set.name}: ${id}`);
    for (const id of plantsOf(set, "any")) assert.ok(id in FLORA_SPECIES, `${set.name}: ${id}`);
    const { file, of } = groundsFor(set);
    files.add(file);
    assert.equal(of.length, 5, set.name);
  }
  assert.equal(files.size, WOOD_SETS.length);
});

test("a set's words name its own trees, and an edit by them plants them", () => {
  assert.equal(woodsOf("mountain"), undefined);
  for (const set of WOOD_SETS) {
    const words = wordsFor(set.name);
    assert.deepEqual([...words.trees.args.kind.of], Object.keys(set.kinds));
    for (const [kind, id] of Object.entries(set.kinds)) {
      const shape = set.shapes.findIndex((s) => s.id === id), edit = readEdit(words as Words, { do: "trees", kind, ahead: 24, right: 6, count: 3 });
      assert.ok(shape >= 0 && !("why" in edit), `${set.name}: ${kind}`);
      const seed = 8, was = plans.find((p) => p.set === set)!.of[seed - 1], now = compose({ seed, woods: set.name, edits: [edit as Edit] }, picks[seed - 1]), standing = new Set(was.trees.map((t) => t.id)), come = now.trees.filter((t) => !standing.has(t.id));
      assert.ok(now.became[0].done && come.length > 0 && come.every((t) => t.shape === shape), `${set.name}: ${kind}: ${now.became[0].says}`);
    }
  }
  assert.ok(wordsFor("beech").trees.args.kind.of.includes("oak") && wordsFor("larch").trees.args.kind.of.includes("spruce"));
});

test("the address asks for them as the pages' own words do", () => {
  const { place } = OPENS;
  assert.deepEqual([...place.args.woods.of], [...WOODS]);
  assert.deepEqual([...place.args.season.of], [...SEASONS]);
  assert.equal(choiceIn(new URLSearchParams("seed=7&woods=larch&season=october")).woods, "larch");
  assert.ok(!("woods" in choiceIn(new URLSearchParams("seed=7"))) && !("woods" in choiceIn(new URLSearchParams("seed=7&woods=palms"))));
});

test("what is said of a place is a sentence with its woods and its month", () => {
  for (const set of WOOD_SETS) for (const layout of LAYOUTS) {
    const says = sayOf(set, layout, "October");
    assert.match(says, /^[A-Z].*October/);
    assert.ok(!/[\u2013\u2014]/.test(says), says);
  }
});

test("a place in other woods is worked on like any other: its own trees, its own flowers, the visitor's tree, and an address that has it all", () => {
  const shelf = [{ name: "windy", recipe: "Oak/1/lean,12" }];
  for (const set of WOOD_SETS) {
    const first = chosenIn(new URLSearchParams(`seed=9&layout=edge&woods=${set.name}`)), tree = Object.keys(set.kinds)[0], flower = Object.keys(set.flowers)[0], lead = Object.keys(set.leads).at(-1)!;
    const words = wordsWith(["windy"], set.name), edits = [{ do: "trees", kind: tree, ahead: 24, right: 8, count: 3 }, { do: "flowers", kind: flower, ahead: 12, right: -4 }, { do: "trees", kind: "windy", ahead: 30, right: -10 }, { do: "place", leader: lead }].map((e) => { const read = readEdit(words, e); assert.ok(!("why" in read), `${set.name}: ${JSON.stringify(read)}`); return read as Edit; });
    const { state, became } = changed(first, edits, shelf), p = planOf(state), address = addressOf(state);
    assert.ok(became.every((b) => b.done), `${set.name}: ${JSON.stringify(became)}`);
    assert.equal(p.woods, set.name);
    assert.equal(Object.keys(set.leads)[p.drift.leads], lead);
    assert.ok(p.trees.some((t) => kindOf(t.shape, p) === "windy") && p.trees.filter((t) => t.id.startsWith("t") && kindOf(t.shape, p) === tree).length === 3, set.name);
    assert.ok(address.includes(`woods=${set.name}`), address);
    assert.deepEqual(planOf(chosenIn(new URLSearchParams(address))), p, address);
    const said = tell(p, groundOf(p), 30, undefined, p.sun, ["windy"]);
    assert.ok(said.length <= 2500 && said.includes(`woods ${set.name}`) && !said.includes("undefined"), said);
    // (With the same words another number is another place in the same woods.)
    assert.equal(changed(state, [{ do: "place", seed: 12 } as Edit], shelf).state.woods, set.name);
  }
});

test("a visitor's tree is never called what some place calls one of its own", () => {
  for (const { kinds } of WOOD_SETS) for (const name of [...Object.keys(kinds), ...Object.keys(kindsIn())]) assert.ok(notAName(name), name);
});

test("a plain number may stand in other woods from 25 up: half of them do, and each of the four comes as often as the others", () => {
  for (let seed = 0; seed < WOODS_FROM; seed++) { assert.equal(woodsFor(seed), "mountain"); assert.equal(chosenIn(new URLSearchParams(`seed=${seed}`)).woods, undefined, `number ${seed} is as it was chosen`); }
  assert.equal(WOODS_FROM, 25);
  const orders = new Set<string>();
  for (let from = WOODS_FROM; from < 1625; from += 8) {
    const eight = Array.from({ length: 8 }, (_, i) => woodsFor(from + i));
    assert.deepEqual([...eight].sort(), ["beech", "heath", "larch", "mountain", "mountain", "mountain", "mountain", "wet"], `from ${from}`);
    orders.add(eight.join(" "));
  }
  assert.ok(orders.size > 150, `${orders.size} orders in 200`);
});

test("an address says the woods only where they are not the number's, and gives the same place again", () => {
  const at = (words: string) => chosenIn(new URLSearchParams(words));
  for (let seed = WOODS_FROM; seed < WOODS_FROM + 16; seed++) {
    const plain = at(`seed=${seed}`), dealt = woodsFor(seed), p = planOf(plain);
    assert.equal(p.woods ?? "mountain", dealt);
    assert.equal(addressOf(plain), `seed=${seed}`);
    assert.deepEqual(p, planOf(at(`seed=${seed}&woods=${dealt}`)));
    for (const woods of WOODS) {
      const there = at(`seed=${seed}&woods=${woods}`), words = addressOf(there);
      assert.equal(words.includes("woods="), woods !== dealt, words);
      assert.deepEqual(planOf(at(words)), planOf(there), words);
    }
    // (On an open page another number keeps the woods that are loaded, and the address says so.)
    const moved = changed(at("seed=7"), [{ do: "place", seed } as Edit]).state;
    assert.equal(planOf(at(addressOf(moved))).woods, undefined, addressOf(moved));
  }
});

test("who asks for the mountain meadow's flowers gets the mountain wood, whatever the number", () => {
  const seed = Array.from({ length: 8 }, (_, i) => WOODS_FROM + i).find((n) => woodsFor(n) !== "mountain")!, ask = (args: Record<string, unknown>) => { const to = opened({ page: "place", ...args }, {}, () => seed); assert.ok("to" in to, JSON.stringify(to)); return chosenIn(new URLSearchParams(to.to.split("?")[1])); };
  assert.equal(ask({ leader: "poppies" }).woods, undefined);
  assert.equal(ask({ leader: "poppies" }).leader, "poppies");
  assert.equal(ask({}).woods, woodsFor(seed));
});
