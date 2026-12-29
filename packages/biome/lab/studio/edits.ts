// What can be changed in the studio, by hand, from an address or by a person's own AI app: the table of edits, the state
// they change (plain data, all of it), and what each does to it. Nothing is drawn or grown here.
// Directions are told in degrees round the thing from its own front: 0 toward who looks at the front, 90 to their right.

import { PLAIN_FLORA_SPECIES, bestDayOf, bestSeedOf } from "webgpu-flora";
import { type GrownTree, leastCrownRadius, lifeStageSizes } from "webgpu-trees";
import type { Edit, Words } from "../steer/words.ts";
import { spell, unspell } from "../steer/words.ts";
import { type Kept, LONGEST_RECIPE, SHELF, keptAs, notAName, withKept, without } from "./kept.ts";
import { type Limb, MOST_LEAN, NO_WORK, type Work, goneOf, runsInto, within } from "./limbs.ts";
import { KINDS, type Kind, LEVELS, ROCKS, THINGS, TREES, type Thing, dayName, grownOn, long, thingOf } from "./words.ts";

export interface TreeShape { height: number; crownRadius: number; crownBase: number; /** 1 as its kind stands at its best, 0 as chance has it. */ ideal: number; /** How stout its trunk is beside what its kind has at this size: an old one's is more. */ trunk: number }
export interface Spot { /** Which side of it one stands on (degrees from its front); for a limb it may be left open: the side where the fewest leaves are in the way. */ round?: number; /** Degrees over the level. */ high: number; /** 1: all of it just fits. */ far: number; /** Looks at where this limb leaves the trunk. */ limb?: string }
export const SHOWS = ["lit", "color", "normal", "roughness", "occlusion", "triangles"] as const;
export interface StudioState {
  kind: Kind; id: string; seed: number; day: number; size: number; moss: number; lichen: number; texture: number; level: number;
  /** For a tree: how old, the shape it is grown to, and what is done to it once it stands. */
  tree: { age: number; shape: TreeShape; work: Work } | null;
  look: { sun: { high: number; from: number }; wind: number; as: (typeof SHOWS)[number]; person: boolean; /** Where an app put the camera; null: where the person has it. */ spot: Spot | null };
  /** The trees the person has kept (kept.ts), where there are any. It is no part of the thing: neither an address nor a file has it. */
  shelf?: readonly Kept[];
}
/** A tree that stands, by the key it was grown to, with its limbs' names. */
export type Known = (key: string) => { tree: GrownTree; limbs: Limb[] } | undefined;
export interface Became { done: boolean; says: string }

const tidy = (v: number) => Math.round(v * 100) / 100, clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** A thing's name as one word, to be asked for by. */
export const wordOf = (name: string) => name.replace(/[^A-Za-z0-9]+(.)?/g, (_, l?: string) => (l ?? "").toUpperCase());
const ALL = KINDS.flatMap((k) => THINGS[k]), BY_WORD = new Map(ALL.map((t) => [wordOf(t.name), t]));
export const treeOf = (id: string) => TREES.find((s) => s.name === id)!;
export const plantOf = (id: string) => PLAIN_FLORA_SPECIES.find((s) => s.id === id)!;
export const rockOf = (id: string) => ROCKS.find((a) => a.name === id)!;
/** Nothing grows on glass. */
export const baldRock = (id: string) => (rockOf(id).shine ?? 0) > 0.85;

// --- how old a tree is ---

/** Where the library's four ages lie on the way from 0, a sapling, to 1, as large as its kind's own row. */
const AGES = [0, 0.35, 0.7, 1];
export const OLDEST = 1.3;
/** The trunk a tree of this size is grown with (m): as stout as its kind's, for its height and the crown it carries. */
export const trunkFor = (id: string, { height, crownRadius, trunk }: Pick<TreeShape, "height" | "crownRadius" | "trunk">) => { const sp = treeOf(id), tall = height / sp.height; return sp.trunkRadius * tall * Math.sqrt(crownRadius / sp.crownRadius / tall) * trunk; };
/** The size a tree of this age has. Past 1 it hardly grows taller: its crown goes on broadening and its trunk grows stout. */
export function shapeAt(id: string, age: number, ideal = 1): TreeShape {
  const sizes = lifeStageSizes(treeOf(id)).map((s) => s.size), k = age >= AGES[2] ? 2 : age >= AGES[1] ? 1 : 0, t = clamp((age - AGES[k]) / (AGES[k + 1] - AGES[k]), 0, 1), old = clamp((age - 1) / (OLDEST - 1), 0, 1);
  const between = (f: "height" | "crownRadius" | "crownBase" | "trunkRadius") => (t === 1 ? sizes[k + 1][f] : sizes[k][f] + (sizes[k + 1][f] - sizes[k][f]) * t);
  if (age === 1) return { ...own(id), ideal };
  const height = tidy(between("height") * (1 + 0.04 * old)), crownRadius = tidy(between("crownRadius") * (1 + 0.2 * old));
  return { height, crownRadius, crownBase: tidy(between("crownBase")), ideal, trunk: tidy(clamp((between("trunkRadius") / trunkFor(id, { height, crownRadius, trunk: 1 })) * (1 + 0.6 * old), 0.3, 2)) };
}
export const ageName = (age: number) => (age < 0.18 ? "A sapling" : age < 0.5 ? "Young" : age < 0.85 ? "Half grown" : age <= 1.1 ? "Full grown" : "Old");
const own = (id: string): TreeShape => { const { height, crownRadius, crownBase } = treeOf(id); return { height, crownRadius, crownBase, ideal: 1, trunk: 1 }; };
export const growKey = (id: string, seed: number, s: TreeShape) => [id, seed, s.height, s.crownRadius, s.crownBase, s.ideal, s.trunk].join("/");
export const keyOf = (s: StudioState) => (s.tree ? growKey(s.id, s.seed, s.tree.shape) : "");

// --- a thing as it comes ---

export const LOOK: StudioState["look"] = { sun: { high: 38, from: 328 }, wind: 0, as: "lit", person: false, spot: null };
export function fresh({ kind, id }: Pick<Thing, "kind" | "id">, seed?: number, look = LOOK): StudioState {
  const thing = thingOf(kind, id)!, [moss, lichen] = grownOn(thing);
  return {
    kind, id, seed: seed ?? (kind === "plant" ? bestSeedOf(plantOf(id)) : 1), day: kind === "plant" ? bestDayOf(plantOf(id)) : 200, size: 1, moss: kind === "rock" && rockOf(id).moss === 0 ? 0 : moss, lichen, texture: 1024, level: 0,
    tree: kind === "tree" ? { age: 1, shape: own(id), work: NO_WORK } : null, look: { ...look, spot: null },
  };
}

// --- the table ---

const limb = { is: "id", says: "Its name in the list, such as limb3." } as const, toward = "Degrees from the tree's front: 0 toward who looks at the front, 90 to their right, 180 away, 270 to their left.";
export const STUDIO_WORDS = {
  pick: { says: "Puts another tree, plant or rock on the table, as it comes.", args: { name: { is: "word", of: [...BY_WORD.keys()], says: "Which." }, seed: { is: "number", least: 1, most: 99999, whole: true, may: true, says: "Which one of its kind: each number is another tree. Left out: the first." } } },
  another: { says: "Another one of the same kind, as old and as large. A new tree has other limbs: cuts and bends stay with the old one.", args: { seed: { is: "number", least: 1, most: 99999, whole: true, may: true, says: "Which. Left out: the next." } } },
  fresh: { says: "The thing on the table as it comes, without any change.", args: {} },
  day: { says: "The day of the year, for a tree or a plant: leaves in spring, flowers, autumn colours, bare wood in winter.", args: { to: { is: "number", least: 1, most: 365, whole: true, says: "1 is 1 January, 120 the end of April, 200 the middle of July, 290 the middle of October." } } },
  age: { says: "How old a tree is: its size, its form and its trunk together. It is grown again.", args: { to: { is: "number", least: 0, most: OLDEST, says: "0 a sapling, 0.35 young, 0.7 half grown, 1 full grown, 1.3 old: broader, and stout in the trunk. It looks older still with a habit of 0.3 (shape) and gnarled 0.5 (limbs)." } } },
  shape: { says: "The size a tree is grown to. Only what is given changes. It is grown again.", args: {
    height: { is: "number", least: 0.3, most: 90, unit: "m", may: true, says: "From 0.15 to 1.3 times its kind's own." }, across: { is: "number", least: 0.2, most: 60, unit: "m", may: true, says: "How wide its crown is, from 0.1 to 1.35 times its kind's own." },
    base: { is: "number", least: 0, most: 50, unit: "m", may: true, says: "How high its lowest branches are." }, habit: { is: "number", least: 0, most: 1, may: true, says: "1 as its kind stands at its best, 0 as chance has it: gaps, knocks and an uneven crown." } } },
  lean: { says: "Leans a tree, as one that stands in a steady wind: trunk and limbs go over, and its crown trails away from the wind.", args: { by: { is: "number", least: 0, most: MOST_LEAN, unit: "degrees", says: "How far its trunk leans at the foot. 0: upright." }, toward: { is: "number", least: 0, most: 360, unit: "degrees", usual: 90, says: toward } } },
  limbs: { says: "How all limbs of a tree go, beside how they grew. Only what is given changes.", args: { rise: { is: "number", least: -1, most: 1, may: true, says: "1 steeply up, 0 as they grew, -1 low and wide." }, droop: { is: "number", least: -1, most: 1, may: true, says: "1 their ends hang, 0 as they grew, -1 their ends turn up." }, gnarled: { is: "number", least: 0, most: 1, may: true, says: "0 as they grew, 1 crooked." } } },
  leaves: { says: "How full a tree is in leaf.", args: { much: { is: "number", least: 0.3, most: 1.5, says: "1 as it grew, 0.3 thin, 1.5 dense." } } },
  cut: { says: "Cuts a limb off where it leaves the trunk, with all it bears. The other limbs keep their names.", args: { limb } },
  clear: { says: "Clears the trunk: every limb that leaves it lower than this is cut.", args: { to: { is: "number", least: 0, most: 40, unit: "m", says: "How high. 0: none." } } },
  bend: { says: "Bends a limb where it leaves the trunk, with all it bears. Told from how it grew: a second bend of the same limb takes the place of the first.", args: { limb, up: { is: "number", least: -90, most: 90, unit: "degrees", usual: 0, says: "Raised by so much; less than 0 lowered." }, round: { is: "number", least: -90, most: 90, unit: "degrees", usual: 0, says: "Turned round the trunk by so much: more than 0 from the front toward the right, as directions are counted; less than 0 the other way." } } },
  mend: { says: "Puts a limb that was cut or bent back as it grew.", args: { limb: { is: "id", may: true, says: "Its name. Left out: all of them." } } },
  size: { says: "How large a plant or a rock is.", args: { to: { is: "number", least: 0.5, most: 1.6, says: "1 as it comes." } } },
  moss: { says: "How much moss grows on a rock.", args: { much: { is: "number", least: 0, most: 2, says: "0 none, 0.6 some, 2 all it can carry." } } },
  lichen: { says: "How much lichen grows on a rock.", args: { much: { is: "number", least: 0, most: 1.5, says: "0 none, 0.4 some, 1.5 all it can carry." } } },
  pictures: { says: "How fine a rock's own pictures are. More makes larger files.", args: { points: { is: "word", of: ["512", "1024", "2048"], says: "Points a side." } } },
  level: { says: "Which level of detail stands on the table.", args: { to: { is: "number", least: 0, most: 3, whole: true, says: "0 close, 1 middle, 2 far, 3 farthest, where it has that many." } } },
  sun: { says: "Where the sun stands. Only what is given changes.", args: { high: { is: "number", least: 4, most: 80, unit: "degrees", may: true, says: "Over the level: 6 is a sunset, 60 noon in summer." }, from: { is: "number", least: 0, most: 360, unit: "degrees", may: true, says: "Which side it shines from. 0: it lights the front." } } },
  wind: { says: "How hard the wind blows. In a wind the picture is a little rougher.", args: { to: { is: "number", least: 0, most: 1, says: "0 still, 1 a stiff breeze." } } },
  show: { says: "What of it is shown.", args: { as: { is: "word", of: SHOWS, says: "lit is the thing in the sun; the others are its maps and its triangles." } } },
  person: { says: "A person of 1.75 m beside it, for its size. Not beside things under 0.7 m.", args: { there: { is: "word", of: ["yes", "no"], usual: "yes", says: "Whether they stand there." } } },
  keep: { says: "Keeps the tree that stands here on a small shelf in this person's browser, with all that was done to it, under a name. In a made place (`open` with page \"place\") the edit trees then plants it, with that name as its kind.", args: { name: { is: "id", theirs: true, says: "One word of letters and digits, such as windyOak. A tree kept before under that name makes room for it." } } },
  bring: { says: "Puts a tree that was kept on the table again, as it was kept.", args: { name: { is: "id", says: "Its name." } } },
  forget: { says: "Takes a kept tree off the shelf. In places where it stands already it goes on standing.", args: { name: { is: "id", says: "Its name." } } },
  camera: { says: "Where the person looks at it from.", args: { round: { is: "number", least: 0, most: 360, unit: "degrees", may: true, says: "Which side: 0 its front, 90 its right, 180 its back, 270 its left. Left out: a little left of its front, or where a limb is seen best." }, high: { is: "number", least: 0, most: 88, unit: "degrees", usual: 6, says: "Over the level: 88 is from above." }, far: { is: "number", least: 0.1, most: 4, usual: 1, says: "1: all of it just fits. Less is closer." }, limb: { is: "id", may: true, says: "Looks at where this limb leaves the trunk, from near by." } } },
} as const satisfies Words;

// --- what each does ---

const SIDES = ["the front", "the front right", "the right", "the back right", "the back", "the back left", "the left", "the front left"];
export const sideOf = (way: number) => SIDES[Math.round((((way % 360) + 360) % 360) / 45) % 8];
export const share = (v: number) => (v < 0.01 ? "under 1 %" : `${Math.round(v * 100)} %`);
/** The least of its leaves a tree keeps. */
const LEFT = 0.04;
const leftOf = (limbs: readonly Limb[], work: Work) => { const gone = goneOf(limbs, work); return 1 - limbs.reduce((n, l) => n + (gone.has(l.name) ? l.bears : 0), 0); };

const yes = (state: StudioState, says: string) => ({ state, done: true, says }), no = (state: StudioState, says: string) => ({ state, done: false, says });
type Got = { state: StudioState } & Became;

/** `trusting`: an address that is read before its tree has grown, whose limbs' names nobody can check yet. */
function change(s: StudioState, e: Edit, known: Known, trusting: boolean): Got {
  const thing = thingOf(s.kind, s.id)!, n = (k: string) => e[k] as number | undefined, tree = s.tree, only = (what: Kind) => no(s, `that is for a ${what}, and this is a ${s.kind}`);
  const looked = (look: Partial<StudioState["look"]>, says: string) => yes({ ...s, look: { ...s.look, ...look } }, says);
  const worked = (work: Partial<Work>, says: string) => yes({ ...s, tree: { ...tree!, work: { ...tree!.work, ...work } } }, says);
  /** Another tree, or this one grown otherwise: its limbs are others, and what was done to each goes. */
  const grown = (to: Partial<StudioState>, more: Partial<NonNullable<StudioState["tree"]>>, says: string) => {
    const { cuts, bends } = tree!.work, lost = cuts.length + Object.keys(bends).length, next: StudioState = { ...s, ...to, tree: { ...tree!, ...more, work: { ...tree!.work, cuts: [], bends: {} } } };
    if (keyOf(next) === keyOf(s)) return yes({ ...s, ...to, tree: { ...tree!, ...more } }, says);
    return yes({ ...next, look: { ...s.look, spot: s.look.spot?.limb ? null : s.look.spot } }, `${says}${lost ? ` It has new limbs, with new names: ${lost === 1 ? "the one that was cut or bent is" : `the ${lost} that were cut or bent are`} whole again.` : ""}`);
  };
  switch (e.do) {
    case "pick": { const to = BY_WORD.get(e.name as string)!, next = freshOn(s, to, n("seed")); return yes(next, `${to.name}${to.latin ? ` (${to.latin})` : ""}, number ${next.seed}.`); }
    case "another": { const seed = n("seed") ?? s.seed + 1; return tree ? grown({ seed }, {}, `${thing.name}, number ${seed}.`) : yes({ ...s, seed }, `${thing.name}, number ${seed}.`); }
    case "fresh": return yes(freshOn(s, s, s.seed), `${thing.name} as it comes.`);
    case "day": return s.kind === "rock" ? no(s, "a rock is the same all the year") : yes({ ...s, day: n("to")! }, `${dayName(n("to")!)}.`);
    case "size": return tree ? no(s, "a tree's size is in \"shape\" and \"age\"") : yes({ ...s, size: n("to")! }, `${n("to")} times its size as it comes.`);
    case "moss": case "lichen": return s.kind !== "rock" ? only("rock") : baldRock(s.id) ? no(s, "nothing grows on glass") : yes({ ...s, [e.do]: n("much")! }, `${e.do} ${n("much")}.`);
    case "pictures": return s.kind !== "rock" ? only("rock") : yes({ ...s, texture: Number(e.points) }, `${e.points} points a side.`);
    case "level": { const to = Math.min(n("to")!, LEVELS[s.kind].length - 1); return yes({ ...s, level: to }, `${LEVELS[s.kind][to]}.`); }
    case "sun": return n("high") === undefined && n("from") === undefined ? no(s, "say how high, or from where") : looked({ sun: { high: n("high") ?? s.look.sun.high, from: n("from") ?? s.look.sun.from } }, `The sun stands ${n("high") ?? s.look.sun.high} degrees high and shines from ${sideOf(n("from") ?? s.look.sun.from)}.`);
    case "wind": return s.kind === "rock" ? no(s, "no wind moves a rock") : looked({ wind: n("to")! }, n("to") ? `Wind ${n("to")}.` : "Still.");
    case "show": return looked({ as: e.as as StudioState["look"]["as"] }, `Shown: ${e.as}.`);
    case "keep": {
      const name = e.name as string, why = notAName(name), shelf = s.shelf ?? [], old = keptAs(shelf, name), recipe = tree ? recipeOf(s) : "";
      if (!tree) return no(s, `only trees can be kept, and this is a ${s.kind}`);
      if (why) return no(s, why);
      if (recipe.length > LONGEST_RECIPE) return no(s, "more was done to it than a name can carry: put some of its limbs back first");
      if (!old && shelf.length >= SHELF) return no(s, `the shelf is full, with ${SHELF} trees: ${shelf.map((k) => k.name).join(", ")}. Forget one first`);
      return old?.recipe === recipe && old.name === name ? no(s, `${name} is kept already, just so`) : yes({ ...s, shelf: withKept(shelf, { name, recipe }) }, `Kept as ${name}${old && old.recipe !== recipe ? ", in the place of the older one" : ""}. In a made place the edit trees plants it with the kind "${name}".`);
    }
    case "forget": { const old = keptAs(s.shelf ?? [], e.name as string); return old ? yes({ ...s, shelf: without(s.shelf!, old.name) }, `${old.name} is off the shelf.`) : no(s, shelfTold(s.shelf)); }
    case "bring": {
      const old = keptAs(s.shelf ?? [], e.name as string), to = old && treeIn(old.recipe);
      return to ? yes({ ...to, look: { ...s.look, spot: null }, shelf: s.shelf }, `${old.name}: ${thingOf("tree", to.id)!.name}, number ${to.seed}.`) : no(s, shelfTold(s.shelf));
    }
    case "person": return looked({ person: e.there === "yes" }, e.there === "yes" ? "A person stands beside it." : "Nobody stands beside it.");
  }
  if (e.do === "camera" && !e.limb) return looked({ spot: { round: n("round") ?? 330, high: n("high")!, far: n("far")! } }, `Seen from ${sideOf(n("round") ?? 330)}.`);
  if (!tree) return only("tree");
  const { shape, work } = tree, sp = treeOf(s.id);
  switch (e.do) {
    case "age": { const age = n("to")!, to = shapeAt(s.id, age, shape.ideal); return grown({}, { age, shape: to }, `${ageName(age)}: ${long(to.height)} tall, ${long(2 * to.crownRadius)} across.`); }
    case "shape": {
      if (["height", "across", "base", "habit"].every((k) => n(k) === undefined)) return no(s, "say its height, across, base or habit");
      const height = tidy(clamp(n("height") ?? shape.height, 0.15 * sp.height, 1.3 * sp.height)), crownBase = tidy(Math.min(n("base") ?? shape.crownBase * (height / shape.height), 0.6 * height)), asked = n("across") === undefined ? shape.crownRadius : clamp(n("across")! / 2, 0.1 * sp.crownRadius, 1.35 * sp.crownRadius);
      // (The library grows no broadleaf thinner than this for its depth: it would look like a post.)
      const crownRadius = tidy(trusting ? asked : Math.max(asked, leastCrownRadius(sp, height, crownBase))), to = { ...shape, height, crownBase, crownRadius, ideal: n("habit") ?? shape.ideal }, wider = crownRadius > asked + 0.01 ? " (no narrower: a crown that deep needs the width)" : "";
      return grown({}, { shape: to }, `${long(height)} tall, ${long(2 * crownRadius)} across${wider}, lowest branches at ${long(crownBase)}, habit ${to.ideal}.`);
    }
    case "lean": return worked({ lean: n("by")!, toward: n("toward")! % 360 }, n("by") ? `It leans ${n("by")} degrees toward ${sideOf(n("toward")!)}.` : "It stands upright.");
    case "limbs": {
      if (["rise", "droop", "gnarled"].every((k) => n(k) === undefined)) return no(s, "say rise, droop or gnarled");
      const to = { rise: n("rise") ?? work.rise, droop: n("droop") ?? work.droop, gnarled: n("gnarled") ?? work.gnarled };
      return worked(to, `Rise ${to.rise}, droop ${to.droop}, gnarled ${to.gnarled}.`);
    }
    case "leaves": return worked({ leaves: n("much")! }, `Leaves ${n("much")}.`);
  }
  const it = known(keyOf(s)), limbs = it?.limbs, name = String(e.limb ?? "").toLowerCase(), l = limbs?.find((k) => k.name === name);
  if (name && !l && !(trusting && !limbs)) return no(s, limbs ? `there is no ${name.slice(0, 20)}: its limbs are limb1 to limb${limbs.length}` : "it has to stand there first, for its limbs to have names: ask for this once it has grown");
  switch (e.do) {
    case "camera": return looked({ spot: { ...(n("round") === undefined ? {} : { round: n("round") }), high: n("high")!, far: n("far")!, limb: name } }, `Seen from near by, at the foot of ${name}.`);
    case "cut": {
      if (work.cuts.includes(name)) return no(s, `${name} is cut already`);
      const { [name]: _, ...bends } = work.bends, to = { ...work, bends, cuts: [...work.cuts, name] };
      if (limbs && leftOf(limbs, to) < LEFT) return no(s, "that would leave it without a crown");
      return worked(to, l ? `${name} is off: it left the trunk at ${long(l.high)} toward ${sideOf(l.way)}, ${long(l.long)} long, and bore ${share(l.bears)} of the leaves.` : `${name} is off.`);
    }
    case "clear": {
      const to = { ...work, clear: n("to")! };
      if (limbs && leftOf(limbs, to) < LEFT) return no(s, `that would leave it without a crown: its highest limb leaves the trunk at ${long(Math.max(...limbs.map((k) => k.high)))}`);
      return worked(to, n("to") ? `Its trunk is clear to ${long(n("to")!)}${limbs ? `: ${limbs.filter((k) => !k.stem && k.high < n("to")!).length} limbs are off` : ""}.` : "No limb is off for its height.");
    }
    case "bend": {
      const asked = { up: n("up")!, round: n("round")! };
      if (limbs && goneOf(limbs, work).has(name)) return no(s, `${name} is cut: mend it first`);
      const bend = it && l ? within(it.tree, l, asked, work.rise) : asked, { [name]: _, ...others } = work.bends, bends = bend.up || bend.round ? { ...others, [name]: bend } : others, into = it && l && bends[name] ? runsInto(it.tree, it.limbs, { ...work, bends }, name) : [];
      const how = [bend.up > 0 ? `raised by ${bend.up} degrees` : bend.up < 0 ? `lowered by ${-bend.up} degrees` : "", bend.round ? `turned by ${bend.round} degrees, toward ${sideOf((l?.way ?? 0) + bend.round)}` : ""].filter(Boolean).join(" and ");
      return worked({ bends }, `${name} is ${how || "as it grew"}.${Math.abs(bend.up - asked.up) >= 1 ? ` (${asked.up} was asked for: ${asked.up < 0 ? "lower it would lie on the ground or hang straight down" : "steeper it would run into the trunk"}.)` : ""}${into.length ? ` It runs through ${into.join(" and ")} there: turn or raise it a little more.` : ""}`);
    }
    case "mend": {
      if (!name) return worked({ cuts: [], bends: {}, clear: 0 }, "All its limbs are as they grew.");
      const { [name]: _, ...bends } = work.bends, cuts = work.cuts.filter((c) => c !== name);
      if (cuts.length === work.cuts.length && !work.bends[name]) return no(s, l && l.high < work.clear ? `${name} is off because the trunk is cleared to ${long(work.clear)}: use "clear"` : `nothing was done to ${name}`);
      return worked({ bends, cuts }, `${name} is as it grew.`);
    }
  }
  return no(s, "that cannot be done here");
}

const shelfTold = (shelf: readonly Kept[] = []) => (shelf.length ? `no tree is kept under that name; there are ${shelf.map((k) => k.name).join(", ")}` : "no tree has been kept yet");
/** Another thing on the same table, in the same light, beside the same shelf. */
export const freshOn = (s: StudioState, to: Pick<Thing, "kind" | "id">, seed?: number): StudioState => ({ ...fresh(to, seed, s.look), ...(s.shelf ? { shelf: s.shelf } : {}) });

/** What a state becomes with these edits, one after the other, and what became of each. */
export function apply(state: StudioState, edits: readonly Edit[], known: Known, trusting = false): { state: StudioState; became: Became[] } {
  const became: Became[] = [];
  for (const e of edits) { const got = change(state, e, known, trusting); state = got.state; became.push({ done: got.done, says: got.says }); }
  return { state, became };
}

// --- in an address ---

/** The edits that make this state of its thing as it comes: `apply(fresh(...), editsOf(state))` is the state again. */
export function editsOf(s: StudioState): Edit[] {
  const as = fresh(s, s.seed), out: Edit[] = [], say = (is: boolean, e: Edit) => { if (is) out.push(e); };
  say(s.day !== as.day, { do: "day", to: s.day });
  if (s.tree) {
    const { age, shape: { height, crownRadius, crownBase, ideal }, work: { cuts, clear, bends, rise, droop, gnarled, lean, toward, leaves } } = s.tree, at = shapeAt(s.id, age);
    say(age !== 1, { do: "age", to: age });
    if (height !== at.height || crownRadius !== at.crownRadius || crownBase !== at.crownBase || ideal !== 1) out.push({ do: "shape", height, across: tidy(2 * crownRadius), base: crownBase, habit: ideal });
    say(lean !== 0, { do: "lean", by: lean, toward });
    if (rise || droop || gnarled) out.push({ do: "limbs", rise, droop, gnarled });
    say(leaves !== 1, { do: "leaves", much: leaves });
    say(clear !== 0, { do: "clear", to: clear });
    for (const c of cuts) out.push({ do: "cut", limb: c });
    for (const [name, { up, round }] of Object.entries(bends)) out.push({ do: "bend", limb: name, up, round });
  }
  say(s.size !== 1, { do: "size", to: s.size });
  say(s.moss !== as.moss, { do: "moss", much: s.moss });
  say(s.lichen !== as.lichen, { do: "lichen", much: s.lichen });
  say(s.texture !== 1024, { do: "pictures", points: String(s.texture) });
  say(s.level !== 0, { do: "level", to: s.level });
  const { sun, wind, as: shown, person, spot } = s.look;
  if (sun.high !== LOOK.sun.high || sun.from !== LOOK.sun.from) out.push({ do: "sun", ...sun });
  say(wind !== 0, { do: "wind", to: wind });
  say(shown !== "lit", { do: "show", as: shown });
  say(person, { do: "person", there: "yes" });
  if (spot) out.push({ do: "camera", ...spot } as Edit);
  return out;
}
/** An address longer than this is cut short by some that pass it on: the thing alone is in it then. */
const LONGEST = 1800;
/** What follows the page's address: `#tree/Oak/1`, and each change after that; the thing alone where that is too long. */
export function hashOf(s: StudioState): string {
  const thing = `#${s.kind}/${encodeURIComponent(s.id)}/${s.seed}`, all = [thing, ...editsOf(s).map((e) => spell(STUDIO_WORDS, e))].join("/");
  return all.length > LONGEST ? thing : all;
}
/** Reads it back. What cannot be read (a link may have been cut short or spoilt on its way) asks for nothing. */
export function fromHash(hash: string): StudioState {
  const plain = (text: string) => { try { return decodeURIComponent(text); } catch { return ""; } }, [kind, id, seed, ...changes] = plain(hash.replace(/^#/, "")).split("/"), n = Math.floor(Number(seed));
  const as = fresh(thingOf(kind, id) ?? THINGS.tree[0], n >= 1 && n < 1e6 ? n : undefined);
  return apply(as, changes.map((c) => unspell(STUDIO_WORDS, c)).filter((e): e is Edit => !("why" in e)), () => undefined, true).state;
}

// --- a tree's recipe: all of it that is grown and done, without the day, the light or who looks at it ---

const OF_A_TREE: ReadonlySet<string> = new Set(["age", "shape", "lean", "limbs", "leaves", "clear", "cut", "bend"]);
/** `Oak/1/age,0.5/lean,12`: its kind by one word, its number, and the edits that make it. */
export const recipeOf = (s: StudioState): string => [wordOf(thingOf("tree", s.id)!.name), s.seed, ...editsOf(s).filter((e) => OF_A_TREE.has(e.do)).map((e) => spell(STUDIO_WORDS, e))].join("/");
const read = new Map<string, StudioState | null>();
/** The tree of a recipe as it would stand on the table, or null where it is none. It may come out of an address: only what can be asked for by hand is taken from it. */
export function treeIn(recipe: string): StudioState | null {
  const known = read.get(recipe);
  if (known !== undefined) return known;
  const [word = "", seed, ...changes] = recipe.slice(0, LONGEST_RECIPE).split("/"), thing = [...BY_WORD].find(([w, t]) => t.kind === "tree" && w.toLowerCase() === word.toLowerCase())?.[1], n = Number(seed);
  const edits = changes.map((c) => unspell(STUDIO_WORDS, c)).filter((e): e is Edit => !("why" in e) && OF_A_TREE.has(e.do)), to = thing && Number.isInteger(n) && n >= 1 && n < 1e6 ? apply(fresh(thing, n), edits, () => undefined, true).state : null;
  if (read.size > 40) read.clear();
  read.set(recipe, to);
  return to;
}
