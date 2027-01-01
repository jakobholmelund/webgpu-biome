// What is changed in the studio by a hand, an address or a language model (lab/steer, lab/studio/edits.ts, limbs.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { type GrownTree, growCambiumTree } from "webgpu-trees";
import { type Edit, type Words, guideOf, readEdit, schemaOf, spell, unspell } from "../lab/steer/words.ts";
import { type Known, STUDIO_WORDS, type StudioState, apply, editsOf, fresh, fromHash, hashOf, keyOf, shapeAt, treeOf, wordOf } from "../lab/studio/edits.ts";
import { type Limb, NO_WORK, type Work, limbAt, limbsOf, within, worked } from "../lab/studio/limbs.ts";
import { KINDS, THINGS, TREES } from "../lab/studio/words.ts";

const words: Words = STUDIO_WORDS;
const edit = (e: Record<string, unknown>): Edit => { const read = readEdit(words, e); if ("why" in read) throw new Error(String(read.why)); return read as Edit; };
const grow = (id: string, seed = 1): GrownTree => { const sp = treeOf(id), { height, crownRadius, crownBase, trunkRadius } = sp; return growCambiumTree(sp, { height, crownRadius, crownBase, trunkRadius }, seed, undefined, { ideal: 1, targetWoodNodes: 1500 }); };
const birch = grow("Silver birch"), limbs = limbsOf(birch), spruce = grow("Spruce"), oakState = fresh({ kind: "tree", id: "Oak" }), birchState = fresh({ kind: "tree", id: "Silver birch" });
const known: Known = (key) => (key === keyOf(birchState) ? { tree: birch, limbs } : undefined);
const doing = (state: StudioState, ...edits: Record<string, unknown>[]) => apply(state, edits.map(edit), known);
const work = (to: Partial<Work>): Work => ({ ...NO_WORK, ...to });
const heavy = [...limbs].sort((a, b) => b.bears - a.bears)[0];

/** Nothing of a tree hangs in the air: each piece of wood grows from one before it, and each spray sits by its wood as near as it grew. */
function sound(t: GrownTree, was: GrownTree, why: string): void {
  const s = t.skeleton, { twigs } = t.cambium!, numbers = [s.x, s.y, s.z, s.radius, twigs.x, twigs.y, twigs.z, twigs.dx, twigs.dy, twigs.dz];
  for (const a of numbers) assert.ok(a.every(Number.isFinite), `${why}: a number is none`);
  for (const a of [s.y, s.z, s.radius, s.parent, s.order, s.limb]) assert.equal(a.length, s.count, why);
  for (const a of [twigs.y, twigs.scale, twigs.nodeIndex, twigs.upx, twigs.sky]) assert.equal(a.length, twigs.count, why);
  for (let i = 0; i < s.count; i++) assert.ok(s.parent[i] < i, `${why}: wood before what it grows from`);
  const off = ({ skeleton: k, cambium }: GrownTree) => { const { twigs: w } = cambium!; let far = 0; for (let i = 0; i < w.count; i++) { const n = w.nodeIndex[i]; assert.ok(n >= 0 && n < k.count, `${why}: a spray on no wood`); far = Math.max(far, Math.hypot(w.x[i] - k.x[n], w.y[i] - k.y[n], w.z[i] - k.z[n])); } return far; };
  assert.ok(off(t) <= off(was) + 1e-3, `${why}: a spray ${off(t)} m from its wood, ${off(was)} as it grew`);
}
const lengths = ({ skeleton: s }: GrownTree) => Array.from(s.parent, (p, i) => (p < 0 ? 0 : Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p])));

test("everything on the shelves can be asked for by one word", () => {
  const all = KINDS.flatMap((k) => THINGS[k]), names = new Set(all.map((t) => wordOf(t.name).toLowerCase()));
  assert.equal(names.size, all.length);
  for (const t of all) { const { state, became } = doing(oakState, { do: "pick", name: t.name.replace(/[^\w]/g, " ") }); assert.ok(became[0].done); assert.deepEqual([state.kind, state.id], [t.kind, t.id], t.name); }
});

test("the guide and the schema name every edit and all it takes", () => {
  const guide = guideOf(words), schema = JSON.stringify(schemaOf(words));
  for (const [name, { args }] of Object.entries(words)) for (const k of [name, ...Object.keys(args)]) { assert.ok(guide.includes(`${k}:`)); assert.ok(schema.includes(`"${k}"`)); }
  assert.ok(guide.length < 11000, `${guide.length} characters`);
});

test("a tree's limbs have the same names wherever it is grown, and bear all of its crown between them", () => {
  const bare = (l: Limb[]) => l.map(({ name, high, way }) => [name, high.toFixed(3), way.toFixed(2)]);
  assert.deepEqual(bare(limbsOf(grow("Silver birch"))), bare(limbs));
  assert.notDeepEqual(bare(limbsOf(grow("Silver birch", 2))), bare(limbs));
  assert.ok(limbs.length >= 5 && limbs.reduce((n, l) => n + l.bears, 0) > 0.9);
  for (let i = 1; i < limbs.length; i++) assert.ok(limbs[i].high > limbs[i - 1].high - 0.06, "from the ground up");
  assert.ok(limbsOf(spruce).length > 20);
});

test("a cut takes off the limb with all it bears, and nothing else", () => {
  const of = limbAt(birch, limbs), i = limbs.indexOf(heavy), { tree, of: after } = worked(birch, limbs, work({ cuts: [heavy.name] }));
  sound(tree, birch, "cut");
  const mine = birch.cambium!.twigs.nodeIndex.filter((n) => of[n] === i).length;
  assert.ok(mine > 50);
  assert.equal(tree.cambium!.twigs.count, birch.cambium!.twigs.count - mine);
  assert.ok(!after.includes(i) && after.length === tree.skeleton.count);
  // Where the limb was the trunk goes over into what is left in a curve: nowhere thinner than a quarter less from one piece of it to the next, nor thicker than what bears it.
  const all = worked(birch, limbs, work({ clear: 7 })).tree.skeleton;
  for (let i = 1; i < all.count; i++) if (all.parent[i] >= 0) assert.ok(all.radius[i] <= all.radius[all.parent[i]] * 1.001, `wood ${i} is thicker than what bears it`);
  // The others stand where they stood.
  const place = ({ skeleton: s }: GrownTree) => new Set(Array.from(s.x, (x, k) => `${x} ${s.y[k]} ${s.z[k]}`)), was = place(birch);
  for (const p of place(tree)) assert.ok(was.has(p));
  assert.ok(Math.max(...tree.skeleton.radius) === Math.max(...birch.skeleton.radius));
});

test("a trunk is cleared to the height asked for", () => {
  const all = limbsOf(spruce), { tree } = worked(spruce, all, work({ clear: 5 })), s = tree.skeleton;
  sound(tree, spruce, "clear");
  for (let i = 0; i < s.count; i++) if (s.order[i] > 0 && s.order[s.parent[i]] === 0) assert.ok(s.y[s.parent[i]] >= 5 - 1e-6, `a branch at ${s.y[s.parent[i]]} m`);
});

test("a bent limb keeps its foot, its length and its leaves, and stays off the ground", () => {
  const of = limbAt(birch, limbs), i = limbs.indexOf(heavy), bend = within(birch, heavy, { up: 25, round: -40 }, 0), { tree } = worked(birch, limbs, work({ bends: { [heavy.name]: bend } })), s = tree.skeleton, w = birch.skeleton;
  sound(tree, birch, "bend");
  assert.equal(bend.round, -40);
  let moved = 0;
  for (let k = 0; k < s.count; k++) { const d = Math.hypot(s.x[k] - w.x[k], s.y[k] - w.y[k], s.z[k] - w.z[k]); if (of[k] === i) moved = Math.max(moved, d); else assert.equal(d, 0, "another limb moved"); }
  assert.ok(moved > 2, `${moved} m`);
  const a = lengths(birch), b = lengths(tree);
  a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < 1e-4 * (1 + v)));
  // Lowered as far as it goes, no leaf lies in the ground.
  for (const l of limbs) { const to = within(birch, l, { up: -90, round: 0 }, 0), { tree: low } = worked(birch, limbs, work({ bends: { [l.name]: to } })); assert.ok(to.up <= 0 && to.up >= -90); assert.ok(Math.min(...low.cambium!.twigs.y) >= Math.min(0.15, Math.min(...birch.cambium!.twigs.y) - 0.02), `${l.name} at ${Math.min(...low.cambium!.twigs.y)} m`); }
});

test("rise, droop, gnarled, lean and leaves each do what they say, and leave a sound tree", () => {
  for (const t of [birch, spruce]) {
    const all = limbsOf(t), as = (to: Partial<Work>) => { const { tree } = worked(t, all, work(to)); sound(tree, t, JSON.stringify(to)); return tree; };
    /** How steeply its limbs rise, each weighed by its leaves; how far its leaves lie toward +x; how crooked its wood is. */
    const rises = (g: GrownTree) => { const l = limbsOf(g); return l.reduce((n, k) => n + k.bears * k.rises, 0) / l.reduce((n, k) => n + k.bears, 0); }, east = ({ cambium }: GrownTree) => { const { x, count } = cambium!.twigs; return x.reduce((n, v) => n + v, 0) / count; };
    const crooked = ({ skeleton: s }: GrownTree) => { let sum = 0, n = 0; for (let i = 0; i < s.count; i++) { const p = s.parent[i], q = p < 0 ? -1 : s.parent[p]; if (q < 0 || s.order[i] !== s.order[p]) continue; const a = [s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]], b = [s.x[p] - s.x[q], s.y[p] - s.y[q], s.z[p] - s.z[q]], d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)); sum += Math.acos(Math.min(1, d)); n++; } return sum / n; };
    assert.ok(rises(as({ rise: 1 })) > rises(t) + 12 && rises(as({ rise: -1 })) < rises(t) - 8, `${rises(as({ rise: -1 }))} ${rises(t)} ${rises(as({ rise: 1 }))}`);
    assert.ok(rises(as({ droop: 1 })) < rises(as({ droop: -1 })) - 8);
    assert.ok(crooked(as({ gnarled: 1 })) > 1.1 * crooked(t), `${crooked(t)} ${crooked(as({ gnarled: 1 }))}`);
    assert.ok(east(as({ lean: 20 })) > east(t) + 1 && east(as({ lean: 20, toward: 270 })) < east(t) - 1);
    assert.ok(Math.abs(as({ leaves: 0.4 }).cambium!.twigs.count / t.cambium!.twigs.count - 0.4) < 0.05);
    assert.equal(worked(t, all, NO_WORK).tree, t);
  }
});

test("each age is a size its kind has, one larger than the last", () => {
  for (const sp of TREES) {
    let last = 0;
    for (const age of [0, 0.35, 0.7, 1, 1.3]) { const s = shapeAt(sp.name, age); assert.ok(s.height > last && s.crownRadius > 0 && s.crownBase < s.height, `${sp.name} at ${age}: ${JSON.stringify(s)}`); last = s.height; }
    assert.deepEqual(shapeAt(sp.name, 1), fresh({ kind: "tree", id: sp.name }).tree!.shape);
  }
});

test("a change is made, or a sentence says why not", () => {
  const { state, became } = doing(birchState, { do: "cut", limb: "limb2" }, { do: "bend", limb: "limb3", up: 20 }, { do: "clear", to: 5 }, { do: "lean", by: 8 }, { do: "day", to: 290 });
  assert.ok(became.every((b) => b.done), JSON.stringify(became));
  assert.equal(keyOf(state), keyOf(birchState), "none of it has to be grown again");
  assert.deepEqual(birchState, fresh({ kind: "tree", id: "Silver birch" }), "what was there is as it was");
  const refused = (s: StudioState, e: Record<string, unknown>) => { const got = doing(s, e); assert.ok(!got.became[0].done, JSON.stringify(e)); assert.deepEqual(got.state, s); return got.became[0].says; };
  assert.match(refused(state, { do: "cut", limb: "limb2" }), /already/);
  assert.match(refused(state, { do: "cut", limb: "limb99" }), /no limb99/);
  assert.match(refused(oakState, { do: "cut", limb: "limb1" }), /stand there first/);
  assert.match(refused(birchState, { do: "clear", to: 40 }), /without a crown/);
  assert.match(refused(birchState, { do: "moss", much: 1 }), /for a rock/);
  assert.match(refused(fresh({ kind: "rock", id: "boulderRugged" }), { do: "cut", limb: "limb1" }), /for a tree/);
  assert.deepEqual(doing(state, { do: "mend" }, { do: "lean", by: 0 }, { do: "day", to: 200 }).state.tree!.work, NO_WORK);
  const grown = doing(state, { do: "age", to: 0.5 });
  assert.match(grown.became[0].says, /new limbs/);
  assert.deepEqual([grown.state.tree!.work.cuts, grown.state.tree!.work.bends, grown.state.tree!.work.lean], [[], {}, 8]);
  // Every limb but the last can be cut; a tree keeps a crown.
  const { state: thin, became: all } = doing(birchState, ...limbs.map((l) => ({ do: "cut", limb: l.name })));
  assert.ok(!all.at(-1)!.done && thin.tree!.work.cuts.length >= limbs.length - 3);
});

test("an address holds all of it, and an old one is read as before", () => {
  assert.equal(hashOf(oakState), "#tree/Oak/1");
  assert.deepEqual(fromHash("#tree/Oak/1"), oakState);
  assert.deepEqual(fromHash(""), oakState);
  assert.equal(fromHash("#tree/Silver%20birch/7").seed, 7);
  for (const spoilt of ["#tree/%E0%A4%A/1", "#nothing/here", "#tree/Oak/1/cut", "#tree/Oak/1/explode,3", "#tree/Oak/-4", "#tree/Oak/1//////"]) assert.deepEqual(fromHash(spoilt), oakState, spoilt);
  const made = [
    doing(birchState, { do: "cut", limb: "limb2" }, { do: "bend", limb: "limb3", up: 20, round: -35 }, { do: "clear", to: 5 }, { do: "lean", by: 8.25, toward: 200 }, { do: "limbs", rise: 0.4, gnarled: 0.3 }, { do: "leaves", much: 0.6 }, { do: "sun", high: 12 }, { do: "camera", round: 90, far: 0.5 }, { do: "show", as: "triangles" }, { do: "person" }).state,
    doing(oakState, { do: "age", to: 1.2 }, { do: "shape", across: 21.3, habit: 0.2 }, { do: "day", to: 300 }, { do: "level", to: 2 }, { do: "wind", to: 0.4 }).state, doing(oakState, { do: "age", to: 0 }).state, doing(oakState, { do: "shape", height: 11.11 }).state,
    doing(oakState, { do: "pick", name: "Foxglove", seed: 4 }, { do: "size", to: 1.3 }, { do: "day", to: 99 }).state, doing(oakState, { do: "pick", name: "RuggedBoulder" }, { do: "moss", much: 1.55 }, { do: "lichen", much: 0 }, { do: "pictures", points: "512" }).state,
  ];
  for (const s of made) { assert.ok(hashOf(s).length < 400); assert.deepEqual(fromHash(hashOf(s)), s, hashOf(s)); }
  for (const e of made.flatMap(editsOf)) assert.deepEqual(unspell(words, spell(words, e)), readEdit(words, e));
  for (const t of KINDS.flatMap((k) => THINGS[k])) assert.deepEqual(fromHash(hashOf(fresh(t))), fresh(t), t.id);
});
