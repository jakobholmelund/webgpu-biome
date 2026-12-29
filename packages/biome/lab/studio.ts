// The studio: every tree, plant and rock of the library, changed to taste and taken away as files any program reads.
// What stands on the table is the file itself.

import { GROUND_RECIPES, type GroundRecipeId, type GroundScan, createGroundMaker, floorUnder, zipOf } from "../src/index.ts";
import { piecesOf } from "./places/pack.ts";
import { didNotCome } from "./came.ts";
import { madeWith, madeWithSaid } from "./made-with.ts";
import { mountCard } from "./steer/card.ts";
import { createDesk } from "./steer/desk.ts";
import cards from "./assets/studio/cards.json";
import plantCards from "./assets/studio/plants.avif";
import rockCards from "./assets/studio/rocks.avif";
import treeCards from "./assets/studio/trees.avif";
import { createStudioBench, eyeAt } from "./studio/bench.ts";
import { cookKept } from "./places/made/own.ts";
import { OLDEST, type StudioState, ageName, apply, baldRock, editsOf, fresh, freshOn, fromHash, hashOf, keyOf, recipeOf, shapeAt, treeIn, treeOf, wordOf } from "./studio/edits.ts";
import { changeShelf, freeName, readShelf, valleyWith } from "./studio/kept.ts";
import { createLimbHand } from "./studio/limb-hand.ts";
import { type Limb, MOST_LEAN, NO_WORK, type Work, jointOf, limbsOf } from "./studio/limbs.ts";
import type { MadeLevel, MakeAnswer, MakeOrder, Wood } from "./studio/make-worker.ts";
import { SHOWN, SMALL, type Shown, createView } from "./studio/view.ts";
import { TERMS } from "./links.ts";
import { shut } from "./shut.ts";
import { type Kind, LEVELS, THINGS, type Thing, dayName, long, thingOf } from "./studio/words.ts";
import type { GrownTree } from "webgpu-trees";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const made = <K extends keyof HTMLElementTagNameMap>(tag: K, set: Record<string, unknown> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); Object.assign(e, set); e.append(...inside); return e; };

/** What is wanted on the table, all of it: from the address, by hand, or by a person's own AI app (studio/edits.ts). */
let now: StudioState = { ...fromHash(location.hash), shelf: readShelf() };
const thing = (): Thing => thingOf(now.kind, now.id)!;
let levels: MadeLevel[] = [], credit = "", wood: Wood | undefined;

const say = (text: string) => { $("about").textContent = text; };

// --- the shelves ---

const pressed = new Map<string, HTMLButtonElement>(), SHEETS: Record<Kind, [string, readonly string[]]> = { tree: [treeCards, cards.tree.map((c) => c.id)], plant: [plantCards, cards.plant.map((c) => c.id)], rock: [rockCards, cards.rock.map((c) => c.id)] };
let open = "";
function shelf(kind: Kind): void {
  if (open === kind) return;
  open = kind;
  pressed.clear();
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="from"]')) r.checked = r.value === kind;
  const [sheet, order] = SHEETS[kind], rows = Math.ceil(order.length / 8), groups = new Map<string, Thing[]>();
  for (const t of THINGS[kind]) groups.set(t.shelf, [...(groups.get(t.shelf) ?? []), t]);
  $("things").replaceChildren(...[...groups].flatMap(([name, things]) => [made("h3", { textContent: name }), made("div", { className: "cards" }, ...things.map((t) => {
    const c = made("button", { type: "button", className: "card", title: t.latin ? `${t.name} (${t.latin})` : t.name }, made("span", {}, made("b", { textContent: t.name }))), i = order.indexOf(t.id);
    if (i >= 0) c.style.background = `#2b352c url("${sheet}") ${((i % 8) / 7) * 100}% ${rows > 1 ? (Math.floor(i / 8) / (rows - 1)) * 100 : 0}% / 800% ${rows * 100}%`;
    c.addEventListener("click", () => choose(t));
    pressed.set(`${kind}/${t.id}`, c);
    return c;
  }))]));
  $("things").scrollTop = 0;
}
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="from"]')) r.addEventListener("change", () => { shelf(r.value as Kind); mark(`${now.kind}/${now.id}`); });

const mark = (key: string) => { for (const [k, c] of pressed) c.setAttribute("aria-pressed", String(k === key)); };

// --- where it begins: the shelf lies there before there is anything to draw with ---

let waiting = true;
/** A press on a card: at once, or first of all when the table is there. */
function choose(to: Thing): void {
  if (!waiting) return pick(to);
  now = { ...fresh(to), shelf: now.shelf };
  $("name").textContent = to.name;
  mark(`${to.kind}/${to.id}`);
}
shelf(now.kind);
$("name").textContent = thing().name;
mark(`${now.kind}/${now.id}`);
say("Starting");

const there = await createView($<HTMLCanvasElement>("view"), () => shut("lost"));
if (!there) { shut("gpu" in navigator ? "off" : "none"); throw new Error("no WebGPU"); }
const view = there;
const fill = (r: HTMLInputElement) => r.style.setProperty("--at", `${((+r.value - +r.min) / (+r.max - +r.min)) * 100}%`);

// --- how it is looked at ---

const kinds: Record<Shown, string> = { lit: "In the sun", color: "Colour", normal: "Normal", roughness: "Roughness", occlusion: "Occlusion", triangles: "Triangles" };
/** The light, the wind, what is shown and who stands there as the page last set them (`lookAt`); a hand on a slider sets its own. */
let lookedAt = "";
const look = (to: Partial<StudioState["look"]>) => { now = { ...now, look: { ...now.look, ...to } }; lookedAt = ""; };
for (const kind of SHOWN) {
  const input = made("input", { type: "radio", name: "kind", value: kind });
  input.addEventListener("change", () => { look({ as: kind }); view.as(kind); mine(`Shown: ${kinds[kind].toLowerCase()}`); });
  $("kinds").append(made("label", {}, input, made("span", { textContent: kinds[kind] })));
}
/** The slider's own degrees begin at the right and go round the other way about. */
const high = $<HTMLInputElement>("high"), turn = $<HTMLInputElement>("turn"), wind = $<HTMLInputElement>("wind"), person = $<HTMLInputElement>("person"), SLID = 90;
for (const r of [high, turn]) { r.addEventListener("input", () => { fill(r); look({ sun: { high: +high.value, from: (+turn.value + SLID) % 360 } }); view.sun(+high.value, +turn.value); }); r.addEventListener("change", () => mine("The sun")); }
wind.addEventListener("input", () => { fill(wind); look({ wind: +wind.value }); view.wind(+wind.value); });
wind.addEventListener("change", () => mine("The wind"));
person.addEventListener("change", () => { look({ person: person.checked }); view.person(person.checked); mine("A person beside it"); });
/** Shows it as `now` has it: the light, the wind, what is shown and who stands there, with their sliders. */
function lookAt(): void {
  const { sun, wind: blows, as, person: is } = now.look, windy = now.kind === "rock" ? 0 : blows, key = JSON.stringify([sun, windy, as, is]);
  if (key === lookedAt) return;
  lookedAt = key;
  Object.assign(high, { value: String(sun.high) });
  Object.assign(turn, { value: String((sun.from + 360 - SLID) % 360) });
  Object.assign(wind, { value: String(blows) });
  for (const r of [high, turn, wind]) fill(r);
  person.checked = is;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="kind"]')) r.checked = r.value === as;
  view.sun(sun.high, +turn.value);
  view.wind(windy);
  view.as(as);
  view.person(is);
}
lookAt();

// (Where an app puts the camera it goes once; from then on it is the person's again, and where they had it is where it goes back to.)
let seat = "null", theirs: { eye: typeof view.camera.position; to: typeof view.controls.target } | null = null, seating = false, touched = -1e9;
const sit = ({ eye, to }: { eye: typeof view.camera.position; to: typeof view.controls.target }) => { seating = true; view.camera.position.copy(eye); view.controls.target.copy(to); view.controls.update(); seating = false; };
/** `reset`: the thing is another, and the camera is where one first looks from. */
function seatCamera(reset: boolean): void {
  const { spot } = now.look, key = JSON.stringify(spot);
  if (reset) theirs = null;
  if (key === seat && !(reset && spot)) return;
  const canvas = view.controls.domElement as HTMLCanvasElement, it = known(keyOf(now)), l = spot?.limb ? it?.limbs.find((k) => k.name === spot.limb) : undefined;
  if (spot && (!spot.limb || l)) { theirs ??= { eye: view.camera.position.clone(), to: view.controls.target.clone() }; sit(eyeAt(view, spot, l ? { at: jointOf(it!.tree, it!.limbs, now.tree!.work, l), thick: l.thick, way: l.way } : null, { aspect: canvas.clientWidth / canvas.clientHeight, more: 1.3 }, wood)); }
  else if (!spot && theirs) { sit(theirs); theirs = null; }
  seat = key;
}
view.controls.addEventListener("start", () => { touched = performance.now(); });
view.controls.addEventListener("change", () => { hand.draw(); if (!seating && performance.now() - touched < 1200 && now.look.spot) { look({ spot: null }); before = { ...before, look: { ...before.look, spot: null } }; seat = "null"; theirs = null; } });

// --- the ground it stands on: the thing's own, made while it is looked at ---

const maker = createGroundMaker({ workers: 1 }), meadows = new Map<number, GroundScan>();
let floor = "", alone = false, laying = new AbortController();
async function lay(): Promise<void> {
  // (Under a tree lie its own leaves: last year's in summer, this year's from autumn on; and round it a meadow.)
  const { kind, id, day } = now, { ground } = thing(), tree = kind === "tree", fallen = day < 100 ? 0.6 : day < 262 ? 0 : day < 292 ? 0.45 : 1, under = tree ? `${id} ${fallen}` : ground!;
  if (under === floor || alone) return;
  floor = under;
  laying.abort();
  delete document.documentElement.dataset.floor;
  const { signal } = (laying = new AbortController());
  if (under === "water") { view.ground("water"); document.documentElement.dataset.floor = under; return; }
  const recipe = tree ? floorUnder([id], { fresh: fallen }) : GROUND_RECIPES[ground as GroundRecipeId];
  try {
    for (const points of [256, tree ? 512 : 1024]) {
      const scan = await maker.make(recipe, { points, seed: 1, signal });
      if (tree && !meadows.has(points)) meadows.set(points, await maker.make(GROUND_RECIPES.meadowThatch, { points, seed: 1, signal }));
      if (signal.aborted) return;
      view.ground(scan, tree ? meadows.get(points) : undefined);
    }
    document.documentElement.dataset.floor = under;
  } catch (e) { if (!signal.aborted) { floor = ""; console.warn("studio: no ground:", e); } }
}

// --- making it ---

/** `state`: what it is made for. `reset`: one looks at it from where one first does. */
interface Asked { order: MakeOrder; state: StudioState; reset: boolean }
let worker: Worker | null = null, busy: Asked | null = null, next: Asked | null = null, soon = 0, counting = 0, began = 0, stood: StudioState | null = null, shown = 0;
/** The last trees that were grown, each with its limbs' names: a worker that has not grown it itself is given it. */
const trees = new Map<string, { tree: GrownTree; limbs: Limb[] }>(), KEPT = 6, given = new Set<string>();
const known = (key: string) => trees.get(key);
const orderOf = (s: StudioState): MakeOrder => {
  const { kind, id, seed, size, day } = s, name = id.replace(/\W+/g, "_");
  return kind === "tree" ? { kind, id, name, seed, day, shape: s.tree!.shape, work: s.tree!.work, pack: piecesOf(`grove/studio/${name}.ctrees`) } : kind === "plant" ? { kind, id, name, seed, size, day } : { kind, id, name, seed, size, moss: s.moss, lichen: s.lichen, texture: s.texture };
};
const taking = (on: boolean) => { for (const b of ["glb", "zip"]) $<HTMLButtonElement>(b).disabled = !on; };
const page = document.documentElement;
let settled: (() => void)[] = [];
const settle = (how: "made" | "failed") => { page.dataset.studio = how; const all = settled; settled = []; for (const done of all) done(); };
const address = () => history.replaceState(history.state, "", `${location.pathname}${location.search}${hashOf(now)}`);

/** Makes what is wanted now. `reset`: and looks at it as one first does. */
function make(reset = false): void {
  clearTimeout(soon);
  soon = 0;
  address();
  $("name").textContent = thing().name;
  page.dataset.studio = "making";
  taking(false);
  void lay();
  next = { order: orderOf(now), state: now, reset: reset || !!next?.reset };
  // (The limb that was chosen is of the tree that goes.)
  hand.draw();
  // (A tree that is growing cannot be asked to stop: its worker is let go.)
  if (busy && (busy.state.kind === "tree" || now.kind === "tree") && keyOf(busy.state) !== keyOf(now)) { worker?.terminate(); worker = null; busy = null; }
  if (!busy) send();
}
function send(): void {
  if (!next) return;
  const { order, state, reset } = (busy = next), key = keyOf(state);
  next = null;
  clearInterval(counting);
  began = performance.now();
  say("Making it");
  if (!worker) {
    given.clear();
    worker = new Worker(new URL("./studio/make-worker.ts", import.meta.url), { type: "module" });
    worker.onerror = (e) => { e.preventDefault(); failed(e.message); };
  }
  worker.onmessage = async ({ data }: MessageEvent<MakeAnswer>) => {
    if ("growing" in data) { const since = performance.now(), tell = () => say(`Growing it, twig by twig: ${Math.round((performance.now() - since) / 1000)} s`); clearInterval(counting); tell(); counting = window.setInterval(tell, 1000); return; }
    if ("grown" in data) { trees.set(data.key, { tree: data.grown, limbs: limbsOf(data.grown) }); if (trees.size > KEPT) trees.delete(trees.keys().next().value!); return; }
    clearInterval(counting);
    busy = null;
    if (next) { next.reset ||= reset; return send(); }
    if ("why" in data) return failed(data.why);
    levels = data.levels;
    credit = data.credit ?? "";
    wood = data.wood;
    // (Another thing, or another tree of its kind, is looked at from where one first does; this one goes on being looked at from here.)
    const other = !stood || stood.kind !== state.kind || stood.id !== state.id || keyOf(stood) !== key, first = reset || other;
    await stand(first ? true : state.kind === "tree" && "changed");
    if (busy) return;
    stood = state;
    // (Made after all, at the second try.)
    if (page.dataset.failed) { delete page.dataset.failed; if (!showing) before = now; }
    seatCamera(first);
    hand.stands();
    told();
    taking(true);
    settle("made");
  };
  if (order.kind === "tree") {
    // (The worker keeps as many as the page, and lets go of the same ones.)
    const it = trees.get(key), has = given.delete(key);
    given.add(key);
    if (given.size > KEPT) given.delete(given.keys().next().value!);
    if (it) { trees.delete(key); trees.set(key, it); if (!has) order.tree = it.tree; }
  }
  worker.postMessage(order);
}
/** `why` is for the console: what it says is the library's or the browser's own, and nothing at all where the worker's script did not come. */
function failed(why: string): void {
  clearInterval(counting);
  // (What could not be made is nothing to go back to: the next step is from what still stands there.)
  if (stood && !showing) before = { ...stood, shelf: now.shelf };
  // (A new one asks for its files anew.)
  worker?.terminate();
  worker = null;
  busy = null;
  console.warn("studio:", why || "the worker's script did not come");
  if (next) return send();
  if (didNotCome(why)) {
    const again = made("button", { type: "button", className: "button", textContent: "Try again" });
    again.addEventListener("click", () => make());
    $("about").replaceChildren("Some files did not arrive.", again);
  } else say("This one could not be made. Choose another, or load the page again.");
  page.dataset.failed = "yes";
  settle("failed");
}
const levelNow = () => Math.min(now.level, levels.length - 1);
const stand = (anew: boolean | "changed") => { shown = levelNow(); return view.show(levels[shown].bytes, anew); };
const makeSoon = (reset = false) => { clearTimeout(soon); soon = window.setTimeout(() => make(reset), 220); };

const megabytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
/** Says how large it is, and what its levels are. */
function told(): void {
  const { kind, tree } = now, { latin } = thing(), size = view.size(), asGrown = tree && JSON.stringify(tree.work) === JSON.stringify(NO_WORK) ? tree.shape : null;
  say([latin, `${long(asGrown ? asGrown.height : size.y)} tall`, `${long(asGrown ? 2 * asGrown.crownRadius : Math.max(size.x, size.z))} across`].filter(Boolean).join(", "));
  $("credit").textContent = credit.replace(/^./, (c) => c.toUpperCase());
  $("scale").hidden = Math.max(view.size().x, view.size().y, view.size().z) <= SMALL;
  $("credit").hidden = !credit;
  $("levels").replaceChildren(...levels.map((l, i) => {
    const input = made("input", { type: "radio", name: "level", value: String(i), checked: i === shown });
    input.addEventListener("change", () => { now = { ...now, level: i }; void stand(false); mine("Its level of detail"); });
    return made("label", {}, input, LEVELS[kind][l.level] ?? `Level ${l.level + 1}`, made("output", { textContent: `${l.triangles.toLocaleString("en")} triangles, ${megabytes(l.bytes.length)}` }));
  }));
}

// --- what changes it ---

const hundredth = (v: number) => Math.round(v * 100) / 100;
/** `then`: what follows while it is moved; `why`: what to call it when it is let go. */
function slider(name: string, value: number, [min, max]: readonly [number, number], tell: (v: number) => string, set: (v: number) => void, then: (() => void) | null = makeSoon, why = name): HTMLElement {
  const input = made("input", { type: "range", min: String(min), max: String(max), step: "any", value: String(value) }), out = made("output", { textContent: tell(value) }), row = made("label", { className: "row" }, name, out, input);
  fill(input);
  input.addEventListener("input", () => { fill(input); out.textContent = tell(+input.value); set(hundredth(+input.value)); then?.(); });
  if (why) input.addEventListener("change", () => mine(why));
  return row;
}
const percent = (v: number) => (v < 0.005 ? "None" : `${Math.round(v * 100)} %`);
const work = (to: Partial<Work>) => { now = { ...now, tree: { ...now.tree!, work: { ...now.tree!.work, ...to } } }; };
/** Another shape for the tree has been chosen but not grown yet. */
let draft: { age: number; shape: NonNullable<StudioState["tree"]>["shape"] } | null = null;
function knobs(): void {
  const { kind, id } = now, it = thing(), bald = kind === "rock" && baldRock(id), box = $("knobs"), dice = made("button", { type: "button", className: "button", textContent: kind === "rock" ? "Moss elsewhere" : "Another one" }), again = made("button", { type: "button", className: "button", textContent: "As it comes" });
  dice.addEventListener("click", () => { now = { ...now, seed: now.seed + 1 }; if (now.tree) work({ cuts: [], bends: {} }); knobs(); make(kind === "tree"); mine("Another one"); });
  again.addEventListener("click", () => pick(it));
  box.replaceChildren(made("div", { className: "pair", style: "margin-top: 8px" }, ...(bald ? [] : [dice]), again), made("h3", { textContent: kind === "tree" ? "Its shape" : "How it stands" }));
  if (now.tree) {
    const sp = treeOf(id), { age, shape } = draft ?? now.tree, s = { ...shape }, grow = made("button", { id: "grow", type: "button", className: "button", textContent: "Grow it so", disabled: !draft }), rows = made("div"), { cuts, bends, clear, lean, toward } = now.tree.work, changed = () => { draft = { age: draft?.age ?? age, shape: { ...s } }; grow.disabled = false; };
    grow.addEventListener("click", () => { if (!draft) return; now = { ...now, tree: { ...now.tree!, ...draft } }; work({ cuts: [], bends: {} }); draft = null; knobs(); make(true); mine("Its shape"); });
    const shapes = () => rows.replaceChildren(
      slider("Height", s.height, [Math.min(sp.height * 0.35, s.height), sp.height * 1.25], long, (v) => { s.crownBase = hundredth((s.crownBase * v) / s.height); s.height = v; }, changed, ""), slider("Crown", s.crownRadius, [Math.min(sp.crownRadius * 0.4, s.crownRadius), sp.crownRadius * 1.3], (v) => `${long(2 * v)} across`, (v) => { s.crownRadius = v; }, changed, ""),
      slider("Lowest branches", s.crownBase / s.height, [0.03, 0.6], (v) => `at ${long(v * s.height)}`, (v) => { s.crownBase = hundredth(v * s.height); }, changed, ""), slider("Habit", s.ideal, [0, 1], (v) => (v > 0.66 ? "At its best" : v > 0.33 ? "Some knocks" : "As chance has it"), (v) => { s.ideal = v; }, changed, ""),
    );
    shapes();
    box.append(slider("Age", age, [0, OLDEST], ageName, (v) => { Object.assign(s, shapeAt(id, v, s.ideal)); draft = { age: v, shape: { ...s } }; grow.disabled = false; shapes(); }, null, ""), rows, grow);
    box.append(made("h3", { textContent: "How it stands" }), slider("Lean", lean, [0, MOST_LEAN], (v) => (v < 0.5 ? "Upright" : `${Math.round(v)}°`), (v) => work({ lean: v < 0.5 ? 0 : v, toward: lean ? toward : 90 }), makeSoon, "Its lean"));
    const off = cuts.length + Object.keys(bends).length;
    if (off || clear) { const mend = made("button", { id: "mend", type: "button", className: "button", textContent: "Put its limbs back" }); mend.addEventListener("click", () => { work({ cuts: [], bends: {}, clear: 0 }); knobs(); make(); mine("Its limbs put back"); }); box.append(mend); } else box.append(made("p", { textContent: "Click a limb on the tree to cut or bend it." }));
  } else box.append(slider("Size", now.size, [0.5, 1.6], (v) => `${v.toFixed(2)}×`, (v) => { now = { ...now, size: v }; }, makeSoon, "Its size"));
  if (kind !== "rock") box.append(made("h3", { textContent: "The year" }), slider("Day", now.day, [1, 365], dayName, (v) => { now = { ...now, day: Math.round(v) }; }, () => makeSoon(kind === "tree"), "The day"));
  else {
    const sharp = made("fieldset", { className: "pick", ariaLabel: "Points a side of its pictures", style: "margin: 8px 0 0" }, ...[512, 1024, 2048].map((n) => { const input = made("input", { type: "radio", name: "texture", value: String(n), checked: n === now.texture }); input.addEventListener("change", () => { now = { ...now, texture: n }; make(); mine("Its pictures"); }); return made("label", {}, input, made("span", { textContent: String(n) })); }));
    if (!bald) box.append(made("h3", { textContent: "What grows on it" }), slider("Moss", now.moss, [0, 2], percent, (v) => { now = { ...now, moss: v }; }), slider("Lichen", now.lichen, [0, 1.5], percent, (v) => { now = { ...now, lichen: v }; }));
    box.append(made("h3", { textContent: "Points a side of its pictures" }), sharp);
  }
  if (now.tree) box.append(...keeping());
  $("windy").hidden = kind === "rock";
}

// --- the person's own shelf: trees that were kept, to be put on the table again and to be planted in a place (studio/kept.ts) ---

/** Kept trees are baked one after another: each bake holds a processor and a few hundred megabytes. */
let baking: Promise<unknown> = Promise.resolve();
/** Lays on the shelf what `to` has and `from` has not, and off it the other way about. A tree that is kept is baked there and then for the places it may be planted in, while it is at hand as it grew. */
function shelve(from: StudioState, to: StudioState): void {
  if (from.shelf === to.shelf) return;
  if (!changeShelf(from.shelf ?? [], to.shelf ?? [])) throw new Error("this browser keeps nothing for this page");
  for (const { recipe } of to.shelf ?? []) {
    if (from.shelf?.some((k) => k.recipe === recipe)) continue;
    const state = treeIn(recipe), it = state && known(keyOf(state));
    if (it) baking = baking.then(() => cookKept(recipe, it.tree)).catch((e) => console.warn("studio: not baked yet:", e));
  }
}
function keeping(): HTMLElement[] {
  const shelf = now.shelf ?? [], of = shelf.find((k) => k.recipe === recipeOf(now)), name = made("input", { type: "text", maxLength: 20, value: of?.name ?? freeName(shelf, wordOf(thing().name)), ariaLabel: "A name for it", autocomplete: "off", spellcheck: false }), press = made("button", { type: "submit", className: "button", textContent: "Keep this tree" }), said = made("p", { textContent: "It stays in this browser, and can be planted in a valley." }), form = made("form", { id: "keep" }, name, press);
  said.setAttribute("role", "status");
  /** By the same edits as an app's (studio/edits.ts), so that the same is refused, in the same words. */
  const by = (edit: { do: string; name: string }, why: string) => {
    const { state, became: [{ done, says }] } = apply(now, [edit], known), from = now;
    if (!done) { said.textContent = `${says[0].toUpperCase()}${says.slice(1)}.`; return false; }
    try { shelve(from, state); } catch (e) { said.textContent = `It cannot be kept: ${(e as Error).message}.`; return false; }
    now = state;
    knobs();
    mine(why);
    return true;
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); const as = name.value.trim(); if (by({ do: "keep", name: as }, `Kept as ${as}`)) $("keep").nextElementSibling!.textContent = `Kept as ${as}.`; });
  return [made("h3", { textContent: "Keep it" }), form, said, ...(shelf.length ? [made("ul", { id: "kept" }, ...shelf.map((k) => {
    const bring = made("button", { type: "button", className: "button", textContent: k.name, title: "Put it on the table" }), off = made("button", { type: "button", className: "button", textContent: "Remove", ariaLabel: `Take ${k.name} off the shelf` });
    bring.addEventListener("click", () => { if (by({ do: "bring", name: k.name }, `${k.name}, as it was kept`)) { panes(); make(true); } });
    off.addEventListener("click", () => by({ do: "forget", name: k.name }, `${k.name} taken off the shelf`));
    return made("li", {}, bring, made("a", { className: "button", href: `./${valleyWith(k)}`, textContent: "Plant it", ariaLabel: `Plant ${k.name} in a valley` }), off);
  }))] : [])];
}

/** The panes as `now` has them. `keep`: a shape that was chosen and not grown yet stays chosen. */
function panes(keep = false): void {
  shelf(now.kind);
  mark(`${now.kind}/${now.id}`);
  // (Come from a link, it may stand further down its shelf. The shelf alone moves, never the page.)
  const box = $("things").getBoundingClientRect(), card = pressed.get(`${now.kind}/${now.id}`)?.getBoundingClientRect();
  if (card) $("things").scrollTop += card.bottom > box.bottom ? card.bottom - box.bottom + 14 : card.top < box.top ? card.top - box.top - 14 : 0;
  if (!keep) draft = null;
  knobs();
}
function pick(to: Thing): void {
  now = freshOn(now, to);
  lookAt();
  panes();
  make(to.kind === "tree");
  mine(`${to.name}, as it comes`);
}

// --- a limb chosen on the tree ---

const hand = createLimbHand($<HTMLCanvasElement>("view"), view, {
  there: () => { const it = stood?.tree && known(keyOf(stood)); return it && wood && stood && keyOf(stood) === keyOf(now) ? { limbs: it.limbs, wood, work: now.tree!.work } : null; },
  cut: (name) => { const { [name]: _, ...bends } = now.tree!.work.bends; work({ bends, cuts: [...now.tree!.work.cuts, name] }); knobs(); make(); mine(`Cut ${name}`); },
  bend: (name, to) => { const { [name]: _, ...others } = now.tree!.work.bends; work({ bends: to.up || to.round ? { ...others, [name]: to } : others }); knobs(); make(); mine(`Bent ${name}`); },
});

// --- a person's own AI app at the same table (steer/): what it changes and what the person changes are steps of one line ---

const until = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What was wanted at the last step, and the person's own steps made while an app's was on its way. */
let before = now, showing = 0;
const late: { why: string; was: StudioState }[] = [];
const desk = createDesk<StudioState>(createStudioBench({
  now: () => now, known, view, levels: () => levels, wood: () => wood, making: () => (page.dataset.studio === "making" ? (performance.now() - began) / 1000 : null), stood: () => (page.dataset.studio === "failed" ? stood : undefined),
  async stands(seconds) {
    if (soon) make();
    if (page.dataset.studio === "making") await Promise.race([new Promise<void>((r) => settled.push(r)), until(seconds * 1000)]);
    return page.dataset.studio !== "making";
  },
  async put(state) {
    const from = now;
    showing++;
    before = now = state;
    try {
      shelve(from, state);
      lookAt();
      const same = stood && page.dataset.studio === "made" && !soon && JSON.stringify(orderOf(state)) === JSON.stringify(orderOf(stood));
      if (!same || from.kind !== state.kind || from.id !== state.id || JSON.stringify(from.tree) !== JSON.stringify(state.tree) || from.day !== state.day || from.shelf !== state.shelf) panes(from.id === state.id && keyOf(from) === keyOf(state));
      if (same) { address(); if (levelNow() !== shown) await stand(false); seatCamera(false); told(); }
      else { make(); await Promise.race([new Promise<void>((r) => settled.push(r)), until(40_000)]); }
      if (page.dataset.studio === "failed") throw new Error("it could not be made");
      // (A page behind another draws nothing, and is not waited for.)
      await Promise.race([view.drawn(), until(1200)]);
    } catch (e) {
      // (The desk goes back to what was there before: what the person did meanwhile was done to something that is not there.)
      late.length = 0;
      throw e;
    } finally { showing--; setTimeout(() => { if (!showing) for (const { why, was } of late.splice(0)) desk.did(why, was); }); }
  },
}), () => sessionStorage);
/** The person has changed something: `why` is what it is called among the steps. */
function mine(why: string): void {
  address();
  if (JSON.stringify(before) === JSON.stringify(now)) return;
  const was = before;
  before = now;
  if (showing) late.push({ why, was }); else desk.did(why, was);
}
mountCard(desk, { corner: "bottom right" });

// --- taking it home ---

const save = (bytes: Uint8Array, name: string, type: string) => {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  made("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
const fileName = () => now.id.replace(/\W+/g, "_");
$("glb").addEventListener("click", () => save(levels[shown].bytes, `${fileName()}${shown ? `_LOD${levels[shown].level}` : ""}.glb`, "model/gltf-binary"));
$("zip").addEventListener("click", () => {
  const { kind, seed } = now, it = thing(), name = fileName(), { name: _, ...how } = { ...orderOf(now), pack: undefined, work: undefined }, address = hashOf(now), whole = address.split("/").length === 3 + editsOf(now).length, read = [
    `${it.name}${it.latin ? ` (${it.latin})` : ""}`, "",
    ...levels.map((l) => `${name}_LOD${l.level}.glb: ${LEVELS[kind][l.level].toLowerCase()}, ${l.triangles.toLocaleString("en")} triangles`),
    ...LEVELS[kind].flatMap((_, i) => (levels.some((l) => l.level === i) ? [] : [`There is no LOD${i}: it would be the same as LOD${i - 1}.`])), "",
    "In metres, y up, its foot at the origin. Each file has all it needs.",
    kind === "tree" ? "Let each level keep its own materials: its leaves have pictures of their own, and the farthest is one picture of the whole tree. Only the bark, where a level has it, is the same picture in all." : "The levels share their pictures: in an engine give them the first's materials.",
    ...(kind === "rock" ? [] : ["For a wind of your own: TEXCOORD_1 is the sway of the whole (x) and of the branch or stem (y), TEXCOORD_2 its own number (x) and the flutter of the leaf (y)."]), "",
    `Made in the Biome Graphics studio with ${madeWithSaid(kind)}, from seed ${seed}. make.json says how. Another version may make something else of the same seed.`,
    ...(credit ? ["", credit.replace(/^./, (c) => c.toUpperCase())] : []), "", TERMS, "",
  ].join("\n"), text = new TextEncoder();
  save(zipOf([...levels.map((l) => ({ name: `${name}_LOD${l.level}.glb`, bytes: l.bytes })), { name: "README.txt", bytes: text.encode(read) }, { name: "make.json", bytes: text.encode(JSON.stringify({ madeWith: madeWith(kind), ...how, state: { ...now, shelf: undefined }, ...(whole ? { address: `${location.origin}${location.pathname}${address}` } : {}) }, null, 2)) }]), `${name}.zip`, "application/zip");
});

waiting = false;
before = now;
lookAt();
panes();
make();
// For the tools that take its pictures (tools/cook-cards.mjs).
Object.assign(globalThis, { __desk: desk, __studio: {
  view, state: () => now, wood: () => wood, known: () => known(keyOf(now)), make, pick: (k: string, i: string) => pick(thingOf(k, i)!), levels: () => levels, things: (k: Kind) => THINGS[k].map(({ id, name, latin, shelf }) => ({ id, name, latin, shelf })),
  /** A square picture of a thing alone, and what is said of it. */
  async card(k: string, i: string, side: number) {
    const canvas = $<HTMLCanvasElement>("view"), until = async (is: () => boolean) => { while (!is()) await new Promise((r) => setTimeout(r, 60)); };
    if (canvas.clientWidth !== side) { canvas.style.cssText = `width: ${side}px; height: ${side}px`; alone = true; view.bare(true); await new Promise((r) => setTimeout(r, 200)); }
    delete page.dataset.studio;
    pick(thingOf(k, i)!);
    await until(() => page.dataset.studio === "made" || page.dataset.studio === "failed");
    if (page.dataset.studio === "failed") throw new Error($("about").textContent!);
    await new Promise((r) => setTimeout(r, 250));
    await view.drawn(true);
    const copy = Object.assign(document.createElement("canvas"), { width: side, height: side });
    copy.getContext("2d")!.drawImage(canvas, 0, 0, side, side);
    return { picture: copy.toDataURL("image/png"), says: $("about").textContent };
  },
} });
