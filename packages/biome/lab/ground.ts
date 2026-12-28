// The ground maker: pick a ground, a tree whose floor you want, or a photograph; change what lies there; take it home.

import { ALL_SPECIES } from "webgpu-trees";
import { GROUND_RECIPES, type GroundFall, type GroundRecipe, type GroundRecipeId, type GroundScan, createGroundMaker, floorUnder } from "../src/index.ts";
import groundCards from "./assets/ground/grounds.avif";
import treeCards from "./assets/ground/trees.avif";
import type { TakeOrder } from "./ground/take-worker.ts";
import { SHOWN, type Shown, createView } from "./ground/view.ts";
import { EXTRAS, SHELVES, moreOf, nameOf } from "./ground/words.ts";
import { didNotCome } from "./came.ts";
import { shut } from "./shut.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const made = <K extends keyof HTMLElementTagNameMap>(tag: K, set: Record<string, unknown> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); Object.assign(e, set); e.append(...inside); return e; };
const TREES = [...ALL_SPECIES].map((s) => s.name).sort((a, b) => a.localeCompare(b)), QUICK = 320;
const WEATHER = [["wet", "Rain"], ["water", "Standing water"], ["snow", "Snow"], ["frost", "Frost"]] as const;

const at = {
  from: "ground" as "ground" | "tree" | "photo", id: "mixedWood" as GroundRecipeId, trees: ["Beech"], fresh: 0.6, seed: 1, points: 1024,
  more: new Map<string, number>(), extras: new Map<string, GroundFall>(), sky: {} as Partial<Record<(typeof WEATHER)[number][0], number>>,
  photo: { file: null as Blob | null, name: "", size: 1.2, even: 0.65, deep: 0.012 },
};
const maker = createGroundMaker({ workers: 2 });
let scan: GroundScan | null = null, recipe: GroundRecipe | null = null, order = new AbortController(), soon = 0;

const base = (): GroundRecipe => (at.from === "tree" ? floorUnder(at.trees, { fresh: at.fresh }) : GROUND_RECIPES[at.id]);
const whole = (): GroundRecipe => {
  const b = base();
  return { ...b, ...at.sky, falls: [...b.falls.map((f) => moreOf(f, at.more.get(nameOf(f)) ?? 1)), ...[...at.extras].map(([name, f]) => moreOf(f, at.more.get(name) ?? 1))].filter((f) => f !== null) };
};

// --- the view ---

const there = await createView($<HTMLCanvasElement>("view"), () => shut("lost"));
if (!there) { shut("gpu" in navigator ? "off" : "none"); throw new Error("no WebGPU"); }
const view = there;
const kinds: Record<Shown, string> = { lit: "In the sun", color: "Colour", normal: "Normal", height: "Height", roughness: "Roughness", occlusion: "Occlusion" };
for (const kind of SHOWN) {
  const input = made("input", { type: "radio", name: "kind", value: kind, checked: kind === "lit" });
  input.addEventListener("change", () => view.as(kind));
  $("kinds").append(made("label", {}, input, made("span", { textContent: kinds[kind] })));
}
const fill = (r: HTMLInputElement) => r.style.setProperty("--at", `${((+r.value - +r.min) / (+r.max - +r.min)) * 100}%`);
const high = $<HTMLInputElement>("high"), turn = $<HTMLInputElement>("turn"), sun = () => { fill(high); fill(turn); view.sun(+high.value, +turn.value); };
for (const r of [high, turn]) r.addEventListener("input", sun);
sun();
$("above").addEventListener("click", (e) => { const b = e.currentTarget as HTMLElement, on = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(on)); view.look(on ? "above" : "near"); });
view.onScale((metre) => {
  const cm = [200, 100, 50, 20, 10, 5, 2, 1].find((c) => (c / 100) * metre < 190) ?? 1;
  $("scale").querySelector("span")!.textContent = cm >= 100 ? `${cm / 100} m` : `${cm} cm`;
  $("scale").querySelector("i")!.style.width = `${(cm / 100) * metre}px`;
});

// --- making ---

const far = (share: number) => { const p = $("far"), k = Math.round(share * 100); p.setAttribute("aria-valuenow", String(k)); p.querySelector("i")!.style.width = `${k}%`; };
const wide = (s: GroundScan) => `${s.size} m wide, ${(s.depth * 100).toFixed(1)} cm deep, tiles both ways`;
/** Makes what is asked for: a small likeness of it at once, then the ground itself. */
async function make(): Promise<void> {
  order.abort();
  const mine = (order = new AbortController()), { signal } = mine, about = $("about");
  if (at.from === "photo" && !at.photo.file) return;
  recipe = at.from === "photo" ? null : whole();
  history.replaceState(null, "", at.from === "photo" ? "#photo" : `#${at.from === "tree" ? `under/${at.trees.map(encodeURIComponent).join("+")}` : at.id}/${at.seed}`);
  $("name").textContent = recipe?.name ?? at.photo.name;
  scan = null;
  for (const b of ["zip", "glb"]) $<HTMLButtonElement>(b).disabled = true;
  about.textContent = "Making it";
  far(0);
  document.documentElement.dataset.ground = "making";
  try {
    for (const points of [QUICK, at.points]) {
      // (One of 2048 is not made larger and halved, as the others are: it is what one of 1024 is halved from.)
      const { file, name: _, ...set } = at.photo, whole = points !== QUICK, onProgress = whole ? far : undefined, halve = points <= 1024;
      const got = recipe ? await maker.make(recipe, { points, halve, seed: at.seed, signal, onProgress }) : await maker.fromPhoto(file!, { points, signal, ...set });
      if (signal.aborted) return;
      view.show(got);
      if (whole) scan = got;
    }
  } catch (e) {
    if (signal.aborted) return;
    console.warn("ground maker:", e);
    if (didNotCome(e)) {
      const again = made("button", { type: "button", className: "button", textContent: "Try again" });
      again.addEventListener("click", () => void make());
      about.replaceChildren("Some files did not arrive.", again);
    } else about.textContent = at.from === "photo" ? "This picture could not be read. Choose another." : "This ground could not be made. Choose another, or load the page again.";
    document.documentElement.dataset.ground = "failed";
    return;
  }
  far(1);
  about.textContent = wide(scan!);
  for (const b of ["zip", "glb"]) $<HTMLButtonElement>(b).disabled = false;
  await view.drawn();
  if (!signal.aborted) document.documentElement.dataset.ground = "made";
}
const makeSoon = () => { clearTimeout(soon); soon = window.setTimeout(make, 180); };

// --- what changes it ---

function slider(name: string, value: number, [min, max]: readonly [number, number], say: (v: number) => string, set: (v: number) => void): HTMLElement {
  const input = made("input", { type: "range", min: String(min), max: String(max), step: "any", value: String(value) }), out = made("output", { textContent: say(value) }), row = made("label", { className: "row" }, name, out, input);
  fill(input);
  input.addEventListener("input", () => { fill(input); out.textContent = say(+input.value); set(+input.value); makeSoon(); });
  return row;
}
const percent = (v: number) => (v < 0.005 ? "None" : `${Math.round(v * 100)} %`);
// (The middle of the slider is the ground as it comes; its end three times as much.)
const more = (v: number) => (v <= 1 ? v : 1 + (v - 1) * 2), much = (v: number) => (v < 0.01 ? "None" : `${more(v).toFixed(1)}×`), back = (k: number) => (k <= 1 ? k : 1 + (k - 1) / 2);

function knobs(): void {
  const box = $("knobs");
  box.replaceChildren();
  if (at.from === "photo") {
    const p = at.photo;
    box.append(
      slider("Its width in life", Math.log(p.size), [Math.log(0.2), Math.log(8)], (v) => `${Math.exp(v).toFixed(Math.exp(v) < 1 ? 2 : 1)} m`, (v) => { p.size = Math.exp(v); }),
      slider("Even out its light", p.even, [0, 1], percent, (v) => { p.even = v; }), slider("Relief", p.deep, [0, 0.06], (v) => `${(v * 100).toFixed(1)} cm`, (v) => { p.deep = v; }),
    );
    return;
  }
  const b = base(), names = [...new Set([...b.falls.map(nameOf), ...at.extras.keys()])];
  const dice = made("button", { type: "button", className: "button", textContent: "New seed" }), copy = made("button", { type: "button", className: "button", textContent: "Copy recipe" });
  dice.addEventListener("click", () => { at.seed++; void make(); });
  copy.addEventListener("click", async () => { await navigator.clipboard.writeText(JSON.stringify(whole(), null, 2)); copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy recipe"; }, 1600); });
  const add = made("select", { ariaLabel: "Add something else" }, made("option", { value: "", textContent: "Add something else" }));
  for (const [group, things] of EXTRAS) {
    const free = things.filter(([name]) => !names.includes(name));
    if (free.length) add.append(made("optgroup", { label: group }, ...free.map(([name]) => made("option", { value: name, textContent: name }))));
  }
  add.addEventListener("change", () => {
    const thing = EXTRAS.flatMap(([, things]) => things).find(([name]) => name === add.value);
    if (!thing) return;
    at.extras.set(thing[0], thing[1]);
    knobs();
    void make();
  });
  box.append(
    made("div", { className: "pair" }, dice, copy), made("h3", { textContent: "What lies there" }),
    ...(at.from === "tree" ? [slider("This autumn's fall", at.fresh, [0, 1], percent, (v) => { at.fresh = v; })] : []),
    ...names.map((name) => slider(name, back(at.more.get(name) ?? 1), [0, 2], much, (v) => { at.more.set(name, more(v)); })), add,
    made("h3", { textContent: "Weather" }), ...WEATHER.map(([key, name]) => slider(name, at.sky[key] ?? b[key] ?? 0, [0, 1], percent, (v) => { at.sky[key] = v; })),
  );
}

for (const r of document.querySelectorAll<HTMLInputElement>('input[name="points"]')) r.addEventListener("change", () => { at.points = +r.value; void make(); });

// --- where to start ---

function card(name: string, sheet: string, i: number, of: number, press: () => void): HTMLButtonElement {
  const c = made("button", { type: "button", className: "card" }, made("span", {}, made("b", { textContent: name }))), rows = Math.ceil(of / 8);
  c.style.background = `#2b352c url("${sheet}") ${((i % 8) / 7) * 100}% ${rows > 1 ? (Math.floor(i / 8) / (rows - 1)) * 100 : 0}% / 800% ${rows * 100}%`;
  c.title = name;
  c.addEventListener("click", press);
  return c;
}
const ids = Object.keys(GROUND_RECIPES) as GroundRecipeId[], pressed = new Map<string, HTMLButtonElement>();
const start = (change: () => void) => { change(); at.more.clear(); at.extras.clear(); at.sky = {}; mark(); knobs(); void make(); };
for (const [shelf, on] of SHELVES) {
  $("grounds").append(made("h3", { textContent: shelf }), made("div", { className: "cards" }, ...on.map((id) => {
    const c = card(GROUND_RECIPES[id].name, groundCards, ids.indexOf(id), ids.length, () => start(() => { at.id = id; }));
    pressed.set(id, c);
    return c;
  })));
}
$("trees").querySelector(".cards")!.append(...TREES.map((name, i) => {
  const c = card(name, treeCards, i, TREES.length, () => start(() => {
    if (!$<HTMLInputElement>("mix").checked) at.trees = [name];
    else if (!at.trees.includes(name)) at.trees = [...at.trees, name].slice(-4);
    else if (at.trees.length > 1) at.trees = at.trees.filter((t) => t !== name);
  }));
  pressed.set(name, c);
  return c;
}));
const mark = () => {
  for (const [key, c] of pressed) c.setAttribute("aria-pressed", String(at.from === "tree" ? at.trees.includes(key) : at.from === "ground" && key === at.id));
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="from"]')) { r.checked = r.value === at.from; $(r.value === "ground" ? "grounds" : r.value === "tree" ? "trees" : "photo").hidden = !r.checked; }
};
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="from"]')) r.addEventListener("change", () => start(() => { at.from = r.value as typeof at.from; }));

let shown = "";
const take = (file: Blob | null | undefined, name: string) => {
  if (!file) return;
  if (!file.type.startsWith("image/")) { $("about").textContent = `${name ? `“${name}”` : "This"} is not a picture. Choose a photo of the ground.`; return; }
  const drop = $("drop");
  URL.revokeObjectURL(shown);
  drop.style.backgroundImage = `url("${(shown = URL.createObjectURL(file))}")`;
  drop.classList.add("has");
  drop.querySelector("span")!.textContent = "Choose another";
  start(() => { at.from = "photo"; at.photo.file = file; at.photo.name = name.replace(/\.\w+$/, "") || "Your photograph"; });
};
$<HTMLInputElement>("file").addEventListener("change", (e) => { const f = (e.target as HTMLInputElement).files?.[0]; take(f, f?.name ?? ""); });
addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("over"); });
addEventListener("dragleave", () => document.body.classList.remove("over"));
addEventListener("drop", (e) => { e.preventDefault(); document.body.classList.remove("over"); const f = e.dataTransfer?.files[0]; take(f, f?.name ?? ""); });
addEventListener("paste", (e) => { const f = e.clipboardData?.files[0]; take(f, f?.type.startsWith("image/") ? "Pasted picture" : (f?.name ?? "")); });

// --- taking it home ---

let packer: Worker | null = null;
for (const as of ["zip", "glb"] as const) $(as).addEventListener("click", () => {
  if (!scan) return;
  const button = $<HTMLButtonElement>(as), says = button.textContent, name = (recipe?.id ?? at.photo.name).replace(/\W+/g, "_") || "ground";
  packer ??= new Worker(new URL("./ground/take-worker.ts", import.meta.url), { type: "module" });
  const failed = (why: string) => {
    console.warn("ground maker:", why || "the packing worker's script did not come");
    packer?.terminate(); packer = null;
    button.disabled = false; button.textContent = says;
    $("about").textContent = didNotCome(why) ? "It could not be packed: a file did not arrive. Try again." : "It could not be packed. Try again, or load the page again.";
  };
  packer.onerror = (e) => { e.preventDefault(); failed(e.message); };
  button.disabled = true; button.textContent = "Packing";
  $("about").textContent = wide(scan);
  packer.onmessage = ({ data }: MessageEvent<{ bytes?: Uint8Array<ArrayBuffer>; why?: string }>) => {
    if (!data.bytes) return failed(data.why ?? "");
    button.disabled = false; button.textContent = says;
    const url = URL.createObjectURL(new Blob([data.bytes], { type: as === "zip" ? "application/zip" : "model/gltf-binary" })), link = made("a", { href: url, download: `${name}.${as}` });
    link.click();
    document.documentElement.dataset.took = `${name}.${as} ${data.bytes.length}`;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  packer.postMessage({ scan, recipe, seed: at.seed, name, as } satisfies TakeOrder);
});

Object.assign(globalThis, { __ground: { view, make } });

// --- begin ---

/** (A link may have been cut short or spoilt on its way: what cannot be read is no tree's name.) */
const plain = (part: string) => { try { return decodeURIComponent(part); } catch { return ""; } };
const [what, ...rest] = location.hash.slice(1).split("/");
if (what === "under" && rest[0]) { const all = rest[0].split("+").map(plain).filter((t) => TREES.includes(t)); if (all.length) { at.from = "tree"; at.trees = all; } }
else if (what in GROUND_RECIPES) at.id = what as GroundRecipeId;
at.seed = Math.max(1, Math.round(+(rest.at(-1) ?? 1)) || 1);
start(() => {});
