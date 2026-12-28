// The studio: every tree, plant and rock of the library, changed to taste and taken away as files any program reads.
// What stands on the table is the file itself.

import { PLAIN_FLORA_SPECIES, bestDayOf, bestSeedOf } from "webgpu-flora";
import { GROUND_RECIPES, type GroundRecipeId, type GroundScan, createGroundMaker, floorUnder, zipOf } from "../src/index.ts";
import { piecesOf } from "./places/pack.ts";
import { didNotCome } from "./came.ts";
import { madeWith, madeWithSaid } from "./made-with.ts";
import cards from "./assets/studio/cards.json";
import plantCards from "./assets/studio/plants.avif";
import rockCards from "./assets/studio/rocks.avif";
import treeCards from "./assets/studio/trees.avif";
import type { MadeLevel, MakeAnswer, MakeOrder, TreeShape } from "./studio/make-worker.ts";
import { SHOWN, SMALL, type Shown, createView } from "./studio/view.ts";
import { TERMS } from "./links.ts";
import { shut } from "./shut.ts";
import { type Kind, LEVELS, ROCKS, THINGS, TREES, type Thing, dayName, grownOn, long, thingOf } from "./studio/words.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const made = <K extends keyof HTMLElementTagNameMap>(tag: K, set: Record<string, unknown> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); Object.assign(e, set); e.append(...inside); return e; };

const treeOf = (id: string) => TREES.find((s) => s.name === id)!, plantOf = (id: string) => PLAIN_FLORA_SPECIES.find((s) => s.id === id)!, rockOf = (id: string) => ROCKS.find((a) => a.name === id)!;
const own = (id: string): TreeShape => { const { height, crownRadius, crownBase } = treeOf(id); return { height, crownRadius, crownBase, ideal: 1 }; };
/** The thing on the table and how it is wanted. */
const at = { thing: THINGS.tree[0], seed: 1, size: 1, day: 200, moss: 0.6, lichen: 0.4, texture: 1024, shape: own("Oak") as TreeShape, level: 0 };
let levels: MadeLevel[] = [], credit = "";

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
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="from"]')) r.addEventListener("change", () => { const { thing } = first ?? at; shelf(r.value as Kind); mark(`${thing.kind}/${thing.id}`); });

const mark = (key: string) => { for (const [k, c] of pressed) c.setAttribute("aria-pressed", String(k === key)); };

// --- where it begins: the shelf lies there before there is anything to draw with ---

/** (A link may have been cut short or spoilt on its way: what cannot be read asks for nothing.) */
const plain = (text: string) => { try { return decodeURIComponent(text); } catch { return ""; } };
const [kind, id, seed] = plain(location.hash.slice(1)).split("/");
let first: { thing: Thing; seed?: number } | null = { thing: thingOf(kind, id) ?? THINGS.tree[0], seed: Number(seed) >= 1 ? Math.floor(Number(seed)) : undefined };
/** A press on a card: at once, or first of all when the table is there. */
function choose(thing: Thing): void {
  if (!first) return pick(thing);
  first = { thing };
  $("name").textContent = thing.name;
  mark(`${thing.kind}/${thing.id}`);
}
shelf(first.thing.kind);
$("name").textContent = first.thing.name;
mark(`${first.thing.kind}/${first.thing.id}`);
say("Starting");

const there = await createView($<HTMLCanvasElement>("view"), () => shut("lost"));
if (!there) { shut("gpu" in navigator ? "off" : "none"); throw new Error("no WebGPU"); }
const view = there;
const fill = (r: HTMLInputElement) => r.style.setProperty("--at", `${((+r.value - +r.min) / (+r.max - +r.min)) * 100}%`);

// --- how it is looked at ---

const kinds: Record<Shown, string> = { lit: "In the sun", color: "Colour", normal: "Normal", roughness: "Roughness", occlusion: "Occlusion", triangles: "Triangles" };
for (const kind of SHOWN) {
  const input = made("input", { type: "radio", name: "kind", value: kind, checked: kind === "lit" });
  input.addEventListener("change", () => view.as(kind));
  $("kinds").append(made("label", {}, input, made("span", { textContent: kinds[kind] })));
}
const high = $<HTMLInputElement>("high"), turn = $<HTMLInputElement>("turn"), wind = $<HTMLInputElement>("wind"), sun = () => { fill(high); fill(turn); view.sun(+high.value, +turn.value); };
for (const r of [high, turn]) r.addEventListener("input", sun);
wind.addEventListener("input", () => { fill(wind); view.wind(+wind.value); });
$<HTMLInputElement>("person").addEventListener("change", (e) => view.person((e.target as HTMLInputElement).checked));
fill(wind);
sun();

// --- the ground it stands on: the thing's own, made while it is looked at ---

const maker = createGroundMaker({ workers: 1 }), meadows = new Map<number, GroundScan>();
let floor = "", alone = false, laying = new AbortController();
async function lay(thing: Thing): Promise<void> {
  // (Under a tree lie its own leaves: last year's in summer, this year's from autumn on; and round it a meadow.)
  const tree = thing.kind === "tree", fresh = at.day < 100 ? 0.6 : at.day < 262 ? 0 : at.day < 292 ? 0.45 : 1, mine = tree ? `${thing.id} ${fresh}` : thing.ground!;
  if (mine === floor || alone) return;
  floor = mine;
  laying.abort();
  delete document.documentElement.dataset.floor;
  const { signal } = (laying = new AbortController());
  if (mine === "water") { view.ground("water"); document.documentElement.dataset.floor = mine; return; }
  const recipe = tree ? floorUnder([thing.id], { fresh }) : GROUND_RECIPES[thing.ground as GroundRecipeId];
  try {
    for (const points of [256, tree ? 512 : 1024]) {
      const scan = await maker.make(recipe, { points, seed: 1, signal });
      if (tree && !meadows.has(points)) meadows.set(points, await maker.make(GROUND_RECIPES.meadowThatch, { points, seed: 1, signal }));
      if (signal.aborted) return;
      view.ground(scan, tree ? meadows.get(points) : undefined);
    }
    document.documentElement.dataset.floor = mine;
  } catch (e) { if (!signal.aborted) { floor = ""; console.warn("studio: no ground:", e); } }
}

// --- making it ---

let worker: Worker | null = null, busy: MakeOrder | null = null, next: { order: MakeOrder; anew: boolean } | null = null, soon = 0, counting = 0, stood = "";
const orderOf = (): MakeOrder => {
  const { thing: { kind, id }, seed, size, day } = at, name = id.replace(/\W+/g, "_");
  return kind === "tree" ? { kind, id, name, seed, day, shape: { ...at.shape }, pack: piecesOf(`grove/studio/${name}.ctrees`) } : kind === "plant" ? { kind, id, name, seed, size, day } : { kind, id, name, seed, size, moss: at.moss, lichen: at.lichen, texture: at.texture };
};
const grows = (a: MakeOrder, b: MakeOrder) => a.kind !== "tree" || b.kind !== "tree" || a.id !== b.id || a.seed !== b.seed || JSON.stringify(a.shape) !== JSON.stringify(b.shape);
const taking = (on: boolean) => { for (const b of ["glb", "zip"]) $<HTMLButtonElement>(b).disabled = !on; };

function make(): void {
  clearTimeout(soon);
  const { thing } = at, order = orderOf(), key = `${thing.kind}/${thing.id}`, anew = stood !== key || order.kind === "tree";
  history.replaceState(null, "", `#${thing.kind}/${encodeURIComponent(thing.id)}/${at.seed}`);
  $("name").textContent = thing.name;
  document.documentElement.dataset.studio = "making";
  taking(false);
  void lay(thing);
  next = { order, anew };
  // (A tree that is growing cannot be asked to stop: its worker is let go.)
  if (busy && grows(busy, order)) { worker?.terminate(); worker = null; busy = null; }
  if (!busy) send();
}
function send(): void {
  if (!next) return;
  const { order, anew } = next;
  next = null;
  busy = order;
  say("Making it");
  if (!worker) {
    worker = new Worker(new URL("./studio/make-worker.ts", import.meta.url), { type: "module" });
    worker.onerror = (e) => { e.preventDefault(); failed(e.message); };
  }
  worker.onmessage = async ({ data }: MessageEvent<MakeAnswer>) => {
    if ("growing" in data) { const began = performance.now(), tell = () => say(`Growing it, twig by twig: ${Math.round((performance.now() - began) / 1000)} s`); clearInterval(counting); tell(); counting = window.setInterval(tell, 1000); return; }
    clearInterval(counting);
    busy = null;
    if (next) return send();
    if ("why" in data) return failed(data.why);
    levels = data.levels;
    credit = data.credit ?? "";
    at.level = Math.min(at.level, levels.length - 1);
    const key = `${at.thing.kind}/${at.thing.id}`;
    await stand(anew || stood !== key);
    stood = key;
    if (!busy) { told(); taking(true); document.documentElement.dataset.studio = "made"; }
  };
  worker.postMessage(order);
}
/** `why` is for the console: what it says is the library's or the browser's own, and nothing at all where the worker's script did not come. */
function failed(why: string): void {
  clearInterval(counting);
  // (A new one asks for its files anew.)
  worker?.terminate();
  worker = busy = null;
  console.warn("studio:", why || "the worker's script did not come");
  if (next) return send();
  if (didNotCome(why)) {
    const again = made("button", { type: "button", className: "button", textContent: "Try again" });
    again.addEventListener("click", make);
    $("about").replaceChildren("Some files did not arrive.", again);
  } else say("This one could not be made. Choose another, or load the page again.");
  document.documentElement.dataset.studio = "failed";
}
const stand = (anew: boolean) => view.show(levels[at.level].bytes, anew);
const makeSoon = () => { clearTimeout(soon); soon = window.setTimeout(make, 220); };

const megabytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
/** Says how large it is, and what its levels are. */
function told(): void {
  const { thing } = at, tall = thing.kind === "tree" ? at.shape.height : view.size().y;
  say([thing.latin, `${long(tall)} tall`, `${long(thing.kind === "tree" ? 2 * at.shape.crownRadius : Math.max(view.size().x, view.size().z))} across`].filter(Boolean).join(", "));
  $("credit").textContent = credit.replace(/^./, (c) => c.toUpperCase());
  $("scale").hidden = Math.max(view.size().x, view.size().y, view.size().z) <= SMALL;
  $("credit").hidden = !credit;
  $("levels").replaceChildren(...levels.map((l, i) => {
    const input = made("input", { type: "radio", name: "level", value: String(i), checked: i === at.level });
    input.addEventListener("change", () => { at.level = i; void stand(false); });
    return made("label", {}, input, LEVELS[thing.kind][l.level] ?? `Level ${l.level + 1}`, made("output", { textContent: `${l.triangles.toLocaleString("en")} triangles, ${megabytes(l.bytes.length)}` }));
  }));
}

// --- what changes it ---

function slider(name: string, value: number, [min, max]: readonly [number, number], tell: (v: number) => string, set: (v: number) => void, then: (() => void) | null = makeSoon): HTMLElement {
  const input = made("input", { type: "range", min: String(min), max: String(max), step: "any", value: String(value) }), out = made("output", { textContent: tell(value) }), row = made("label", { className: "row" }, name, out, input);
  fill(input);
  input.addEventListener("input", () => { fill(input); out.textContent = tell(+input.value); set(+input.value); then?.(); });
  return row;
}
const percent = (v: number) => (v < 0.005 ? "None" : `${Math.round(v * 100)} %`);
function knobs(): void {
  // (Nothing grows on glass.)
  const { thing } = at, bald = thing.kind === "rock" && (rockOf(thing.id).shine ?? 0) > 0.85, box = $("knobs"), dice = made("button", { type: "button", className: "button", textContent: thing.kind === "rock" ? "Moss elsewhere" : "Another one" }), again = made("button", { type: "button", className: "button", textContent: "As it comes" });
  dice.addEventListener("click", () => { at.seed++; make(); });
  again.addEventListener("click", () => pick(thing));
  box.replaceChildren(made("div", { className: "pair", style: "margin-top: 8px" }, ...(bald ? [] : [dice]), again), made("h3", { textContent: thing.kind === "tree" ? "Its shape" : "How it stands" }));
  if (thing.kind === "tree") {
    const sp = treeOf(thing.id), s = at.shape, grow = made("button", { id: "grow", type: "button", className: "button", textContent: "Grow it so", disabled: true }), changed = () => { grow.disabled = false; };
    grow.addEventListener("click", () => { grow.disabled = true; make(); });
    box.append(
      slider("Height", s.height, [sp.height * 0.35, sp.height * 1.25], long, (v) => { s.crownBase *= v / s.height; s.height = v; }, changed), slider("Crown", s.crownRadius, [sp.crownRadius * 0.4, sp.crownRadius * 1.3], (v) => `${long(2 * v)} across`, (v) => { s.crownRadius = v; }, changed),
      slider("Lowest branches", s.crownBase / s.height, [0.03, 0.6], (v) => `at ${long(v * s.height)}`, (v) => { s.crownBase = v * s.height; }, changed), slider("Habit", s.ideal, [0, 1], (v) => (v > 0.66 ? "At its best" : v > 0.33 ? "Some knocks" : "As chance has it"), (v) => { s.ideal = v; }, changed), grow,
    );
  } else box.append(slider("Size", at.size, [0.5, 1.6], (v) => `${v.toFixed(2)}×`, (v) => { at.size = v; }));
  if (thing.kind !== "rock") box.append(made("h3", { textContent: "The year" }), slider("Day", at.day, [1, 365], dayName, (v) => { at.day = Math.round(v); }));
  else {
    const sharp = made("fieldset", { className: "pick", ariaLabel: "Points a side of its pictures", style: "margin: 8px 0 0" }, ...[512, 1024, 2048].map((n) => { const input = made("input", { type: "radio", name: "texture", value: String(n), checked: n === at.texture }); input.addEventListener("change", () => { at.texture = n; make(); }); return made("label", {}, input, made("span", { textContent: String(n) })); }));
    if (!bald) box.append(made("h3", { textContent: "What grows on it" }), slider("Moss", at.moss, [0, 2], percent, (v) => { at.moss = v; }), slider("Lichen", at.lichen, [0, 1.5], percent, (v) => { at.lichen = v; }));
    box.append(made("h3", { textContent: "Points a side of its pictures" }), sharp);
  }
  $("windy").hidden = thing.kind === "rock";
}

function pick(thing: Thing, seed = thing.kind === "plant" ? bestSeedOf(plantOf(thing.id)) : 1): void {
  const [moss, lichen] = grownOn(thing);
  Object.assign(at, { thing, seed, size: 1, level: 0, moss: thing.kind === "rock" && rockOf(thing.id).moss === 0 ? 0 : moss, lichen });
  if (thing.kind === "tree") { at.shape = own(thing.id); at.day = 200; }
  if (thing.kind === "plant") at.day = bestDayOf(plantOf(thing.id));
  if (thing.kind === "rock") view.wind(0); else view.wind(+wind.value);
  shelf(thing.kind);
  mark(`${thing.kind}/${thing.id}`);
  // (Come from a link, it may stand further down its shelf. The shelf alone moves, never the page.)
  const box = $("things").getBoundingClientRect(), card = pressed.get(`${thing.kind}/${thing.id}`)?.getBoundingClientRect();
  if (card) $("things").scrollTop += card.bottom > box.bottom ? card.bottom - box.bottom + 14 : card.top < box.top ? card.top - box.top - 14 : 0;
  knobs();
  make();
}

// --- taking it home ---

const save = (bytes: Uint8Array, name: string, type: string) => {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  made("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
const fileName = () => at.thing.id.replace(/\W+/g, "_");
$("glb").addEventListener("click", () => save(levels[at.level].bytes, `${fileName()}${at.level ? `_LOD${levels[at.level].level}` : ""}.glb`, "model/gltf-binary"));
$("zip").addEventListener("click", () => {
  const { thing } = at, name = fileName(), order = orderOf(), read = [
    `${thing.name}${thing.latin ? ` (${thing.latin})` : ""}`, "",
    ...levels.map((l) => `${name}_LOD${l.level}.glb: ${LEVELS[thing.kind][l.level].toLowerCase()}, ${l.triangles.toLocaleString("en")} triangles`),
    ...LEVELS[thing.kind].flatMap((_, i) => (levels.some((l) => l.level === i) ? [] : [`There is no LOD${i}: it would be the same as LOD${i - 1}.`])), "",
    "In metres, y up, its foot at the origin. Each file has all it needs.",
    thing.kind === "tree" ? "Let each level keep its own materials: its leaves have pictures of their own, and the farthest is one picture of the whole tree. Only the bark, where a level has it, is the same picture in all." : "The levels share their pictures: in an engine give them the first's materials.",
    ...(thing.kind === "rock" ? [] : ["For a wind of your own: TEXCOORD_1 is the sway of the whole (x) and of the branch or stem (y), TEXCOORD_2 its own number (x) and the flutter of the leaf (y)."]), "",
    `Made in the Biome Graphics studio with ${madeWithSaid(thing.kind)}, from seed ${at.seed}. make.json says how. Another version may make something else of the same seed.`,
    ...(credit ? ["", credit.replace(/^./, (c) => c.toUpperCase())] : []), "", TERMS, "",
  ].join("\n"), text = new TextEncoder(), { name: _, ...how } = "pack" in order ? { ...order, pack: undefined } : order;
  save(zipOf([...levels.map((l) => ({ name: `${name}_LOD${l.level}.glb`, bytes: l.bytes })), { name: "README.txt", bytes: text.encode(read) }, { name: "make.json", bytes: text.encode(JSON.stringify({ madeWith: madeWith(thing.kind), ...how }, null, 2)) }]), `${name}.zip`, "application/zip");
});

const begin = first;
first = null;
pick(begin.thing, begin.seed);
// For the tools that take its pictures (tools/cook-cards.mjs).
Object.assign(globalThis, { __studio: {
  view, at, make, pick: (k: string, i: string) => pick(thingOf(k, i)!), levels: () => levels, things: (k: Kind) => THINGS[k].map(({ id, name, latin, shelf }) => ({ id, name, latin, shelf })),
  /** A square picture of a thing alone, and what is said of it. */
  async card(k: string, i: string, side: number) {
    const canvas = $<HTMLCanvasElement>("view"), page = document.documentElement, until = async (is: () => boolean) => { while (!is()) await new Promise((r) => setTimeout(r, 60)); };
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
