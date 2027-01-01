// A made place as an app works on it (../../steer/desk.ts): what its edits make of it, how it is changed on the open page
// while somebody walks in it, what is said of it, and pictures. The land is worked out in a worker (survey-worker.ts);
// the place that is there stays until the other is ready, and goes behind a short fade.

import type { GroveDay } from "../../grove/sky.ts";
import type { Became, Bench, From, Picture } from "../../steer/desk.ts";
import type { Edit, Word, Words } from "../../steer/words.ts";
import { type Kept, keptAs, readShelf } from "../../studio/kept.ts";
import type { Made } from "../index.ts";
import { clockFace } from "../../grove/hours.ts";
import { type Layout, LAYOUTS, LIGHTS, type Plan, SEASONS, compose, hourLike } from "./compose.ts";
import { LEADERS, MOUNTAINS, PLACE_WEATHERS, type PlaceWeather, placeWords } from "./edits.ts";
import { MAP, drawMap } from "./map.ts";
import { type Chosen, type LaidValley, MOST_KEPT, type MadePlace, chosenIn, layValley, pickOf, placeOf, planOf, usedOf, usually, wordsFor } from "./mountain.ts";
import { gardener } from "./own.ts";
import type { Answered, Asked } from "./survey-worker.ts";
import { type Here, tell } from "./tell.ts";
import { type Woods, kindsIn, wordsFor as wordsIn, woodsOf } from "./woods.ts";

// ---- What may be asked ----

const share = { is: "number", least: 0, most: 1, may: true } as const;
const DEAL = {
  says: "Changes what the whole place is dealt from. Say only what is to be otherwise. Another seed or layout is another place: every change made before is gone with the old one. With the same seed and layout they stay.",
  args: {
    seed: { is: "number", least: 0, most: 999999, whole: true, may: true, says: "Its number. Another one deals everything anew that is not said here." },
    layout: { is: "word", of: LAYOUTS, may: true, says: "What it opens on: across a lake, along its shore, high above it, a tarn in the wood, a stream, or a meadow from the edge of the wood." },
    wood: { ...share, says: "How much of the land the wood takes. As dealt it is 0.5." }, flowers: { ...share, says: "How much of the meadow the flowers take. As dealt it is 0.5." },
    season: { is: "word", of: SEASONS, may: true, says: "June has its flowers; in September the birches are golden and no flower is out." }, light: { is: "word", of: LIGHTS, may: true, says: "Clear, with the sun well up, or low, an hour from its rise or its setting. For a set hour there is the edit light." },
    mountains: { is: "word", of: MOUNTAINS, may: true, says: "What stands on the skyline." }, leader: { is: "word", of: LEADERS, may: true, says: "Which flowers lead in the meadow." },
    weather: { is: "word", of: PLACE_WEATHERS, may: true, says: "Named sky weather." },
  },
} satisfies Word;
/** `own`: the names of the trees the person has kept in the studio. `woods`: what the place stands in: other trees and flowers there, and another year. */
export function wordsWith(own: readonly string[], woods?: Woods): Words {
  const set = woodsOf(woods), { season, leader, ...args } = DEAL.args;
  return { place: set ? { ...DEAL, args: { ...args, season: { ...season, says: `Its best are ${Object.keys(set.seasons).join(", ")}.` }, leader: { ...leader, of: Object.keys(set.leads) } } } : DEAL, ...placeWords(own, wordsIn(woods)) };
}
export const BENCH_WORDS: Words = wordsWith([]);
const ABOUT = `This is a made place: a mountain valley dealt from a number and then changed by edits. A person walks in it in their browser and sees every change land.
Places are told as ahead and right, in metres, from the spot where the place first opened, looking the way it opened (less than 0: behind, to the left). That spot never moves, so a number means the same before and after a change.
One can walk within about 126 m of the middle; past that are far woods and the mountains, which no edit reaches one by one.
Pictures: from "here" (as the person sees it), "start", "map" (from above, with a grid and the names of what stands near), or { "ahead": 20, "right": -5, "toward": 90, "up": 0 }, where toward is 0 the way the place opened and 90 to the right.
Work as a gardener would: look first, change one thing at a time, look again. The map tells where there is room. Light, sky and start show at once; all else takes a few seconds. A place carries at most ${MOST_KEPT} changes.
What wood it stands in is chosen as a place is opened: \`open\` it anew with \`woods\` (mountain: spruce, pine and birch; beech; larch; heath; wet). Left out there, the number decides it. With the same seed it is the same land, without what was changed on it.
A tree of another kind or shape than these comes from the studio: \`open\` it with page "studio", make the tree there, keep it with the edit keep and a name, then \`open\` with page "back", which brings this place again as it was left. The edit trees then takes that name as a kind. Keep a tree anew under its name and plant it once more, and all of that name here are the new one.`;

/** What an edit takes the place of, where an earlier one of its kind no longer shows. */
const LAST_COUNTS = new Set(["path", "shore", "start", "light", "sky"]);
const alike = (a: Plan, b: Plan) => { const bare = (p: Plan) => JSON.stringify({ ...p, edits: 0, became: 0 }); return bare(a) === bare(b); };

/** What becomes of a place with these edits: those that cannot be done leave no trace, and of those that an edit takes the place of none is kept. `shelf`: the trees the person has kept in the studio. Those that are planted go into the place whole, so that its address has them. */
export function changed(state: Chosen, edits: readonly Edit[], shelf: readonly Kept[] = []): { state: Chosen; became: Became[] } {
  const became: Became[] = edits.map(() => ({ done: false, says: "" })), { edits: before, own: had = [], hand: moved, ...rest } = state;
  let deal: Omit<Chosen, "edits"> = rest, kept = before.map((edit) => ({ edit, i: -1 })), hand = moved;
  edits.forEach((e, i) => {
    // (The light is changed from what it is on the page, where the person may have moved the hour.)
    if (e.do === "light" && hand) { const date = hand.date ?? sunOf().date, clock = hand.clock ?? sunOf().clock; e = { ...e, hour: e.hour ?? (e.day === undefined ? clock : hourLike(clock, date, Number(e.day))), day: e.day ?? date }; hand = undefined; }
    if (e.do !== "place") { kept.push({ edit: e, i }); return; }
    const { do: _, ...given } = e as Edit & Partial<Omit<Chosen, "edits" | "pick" | "own">>, layout: Layout = deal.layout ?? usually(deal.seed).layout, now = { ...usually(deal.seed, deal.woods), ...deal } as Record<string, unknown>;
    const news = Object.entries(given).filter(([k, v]) => now[k] !== v);
    if (!news.length) { became[i] = { done: false, says: Object.keys(given).length ? "it is so already" : `say what is to be otherwise: ${Object.keys(DEAL.args).join(", ")}` }; return; }
    const says: string[] = [], seed = given.seed ?? deal.seed, other = seed !== deal.seed;
    if (other || (given.layout && given.layout !== layout)) {
      for (const k of kept) if (k.i >= 0) became[k.i] = { done: false, says: "gone again: a later edit of the same list asks for another place" };
      deal = { ...(other ? (deal.woods && { woods: deal.woods }) : deal), ...given, seed, pick: 0 };
      deal.pick = pickOf(deal);
      hand = undefined;
      says.push(`another place: seed ${seed}, layout ${deal.layout ?? usually(seed).layout}${before.length ? `; the ${before.length === 1 ? "change" : `${before.length} changes`} made before ${before.length === 1 ? "is" : "are"} gone with the old one` : ""}`);
      kept = [];
    } else {
      const sun = sunOf();
      deal = { ...deal, ...given };
      says.push(news.map(([k, v]) => `${k} ${v}`).join(", "));
      // (What was set by hand would hide what is asked for now.)
      const lit = kept.length;
      if (given.weather) kept = kept.filter((k) => !(k.edit.do === "sky" && "weather" in k.edit));
      if (given.light) { kept = kept.filter((k) => k.edit.do !== "light"); hand = undefined; }
      else if (given.season) {
        // (Its day comes with the season. Its hour stays, unless it would be night then.)
        const date = compose({ ...deal, edits: [] }, deal.pick).sun.date, hour = (v: number) => { const to = hourLike(v, sun.date, date); if (to !== v) says.push(`it is ${clockFace(to)} now, for by ${clockFace(v)} the sun would be down`); return to; };
        kept = kept.flatMap((k) => { if (k.edit.do !== "light") return [k]; const { day: _day, ...edit } = k.edit; if (edit.hour !== undefined) edit.hour = hour(Number(edit.hour)); return Object.keys(edit).length > 1 ? [{ ...k, edit: edit as Edit }] : []; });
        hand = hand?.clock === undefined ? undefined : { clock: hour(hand.clock) };
      }
      if (kept.length < lit) says.push("the light set by hand before is gone");
    }
    became[i] = { done: true, says: says.join("; ") };
  });

  // (A tree that is planted now is the one that lies on the shelf now. What stands there already goes on as it was kept then, unless it has the same name, however that is written.)
  const mine = (e: Edit) => e.do === "trees" && !(String(e.kind) in kindsIn(state.woods)), low = (e: Edit) => String(e.kind).toLowerCase(), news = new Set(kept.flatMap(({ edit: e, i }) => (i >= 0 && mine(e) ? [low(e)] : [])));
  const own = [...new Set(kept.flatMap(({ edit: e }) => (mine(e) ? [low(e)] : [])))].flatMap((name) => { const old = keptAs(had, name), now = keptAs(shelf, name); return (news.has(name) ? now ?? old : old ?? now) ?? []; });
  kept = kept.map((k) => { const name = mine(k.edit) ? keptAs(own, String(k.edit.kind))?.name : undefined; return name && name !== k.edit.kind ? { ...k, edit: { ...k.edit, kind: name } } : k; });
  const planned = (list: typeof kept) => compose({ ...deal, own, edits: list.map((k) => k.edit) }, deal.pick, hand), said = planned(kept).became;
  kept.forEach(({ i, edit }, n) => {
    if (i < 0) return;
    const old = mine(edit) ? keptAs(had, String(edit.kind)) : undefined, other = old && keptAs(own, old.name)?.recipe !== old.recipe && kept.some((k) => k.i < 0 && k.edit.kind === edit.kind);
    became[i] = said[n].done && other ? { done: true, says: `${said[n].says}; the older ones of that name are now so too` } : said[n];
  });
  kept = kept.filter(({ i }, n) => i < 0 || said[n].done);
  let plan = planned(kept);
  for (const late of kept.filter((k) => k.i >= 0 && LAST_COUNTS.has(k.edit.do))) {
    const at = kept.indexOf(late), old = kept.slice(0, at).map((k) => k.edit.do).lastIndexOf(late.edit.do);
    if (old < 0) continue;
    // (Both in one, or the later alone: whichever gives the very same place.)
    for (const edit of [{ ...kept[old].edit, ...late.edit }, late.edit]) {
      const less = kept.map((k) => (k === late ? { ...late, edit } : k)).filter((_, n) => n !== old), there = planned(less);
      if (alike(there, plan)) { kept = less; plan = there; break; }
    }
  }
  for (const over of kept.splice(MOST_KEPT)) if (over.i >= 0) became[over.i] = { done: false, says: `a place carries at most ${MOST_KEPT} changes, and has them` };
  const left = kept.map((k) => k.edit), used = usedOf(own, left);
  return { state: { ...deal, ...(used.length ? { own: used } : {}), edits: left, ...(hand ? { hand } : {}) }, became };

  /** The hour and the day as they are where these edits have come to. (Whatever trees they plant: one that is new here is known by no name yet.) */
  function sunOf() { const { sun } = compose({ ...deal, edits: kept.map((k) => k.edit).filter((e) => e.do !== "trees") }, deal.pick); return { clock: hand?.clock ?? sun.clock, date: hand?.date ?? sun.date }; }
}
/** The hour and the day a page shows with this. */
const hourOf = (of: Chosen) => { const { sun } = planOf(of); return { clock: of.hand?.clock ?? sun.clock, date: of.hand?.date ?? sun.date }; };

// ---- The land, worked out away from the page ----

/** `lay` in a worker; here, where none can be had. `took`: how long the last one was at it (ms). */
export function surveyor() {
  const asked = new Map<number, { plan: Plan; done(laid: LaidValley | Promise<LaidValley>): void }>(), self = { took: 0, away: true, lay };
  let worker: Worker | null = null, no = 0;
  const here = async (plan: Plan) => { await new Promise((r) => setTimeout(r)); const from = performance.now(), laid = layValley(plan); self.took = performance.now() - from; return laid; };
  const without = () => { worker?.terminate(); worker = null; self.away = false; for (const { plan, done } of asked.values()) done(here(plan)); asked.clear(); };
  try {
    worker = new Worker(new URL("./survey-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Answered>) => {
      const one = asked.get(data.no);
      asked.delete(data.no);
      if ("why" in data) one?.done(here(one.plan)); else { self.took = data.took; one?.done(data.laid); }
    };
    worker.onerror = worker.onmessageerror = without;
  } catch { without(); }
  function lay(plan: Plan): Promise<LaidValley> {
    if (!worker) return here(plan);
    return new Promise((done) => { asked.set(++no, { plan, done }); worker!.postMessage({ no, plan } satisfies Asked); });
  }
  return self;
}

/** The place an address asks for, its land begun at once. */
export function openPlace(query: URLSearchParams) {
  const state = chosenIn(query), land = surveyor(), garden = gardener();
  return { place: placeOf(planOf(state), land.lay, garden), garden, bench: (host: Host) => createBench(state, land, host) };
}

// ---- On the page ----

/** What the bench needs of the page (../../grove.ts). */
export interface Host {
  place: MadePlace; grove: Made; canvas: HTMLCanvasElement; day: GroveDay & { weather?: PlaceWeather; shafts?: boolean };
  /** Where the person stands: x, z, the way they look (radians, as three turns a camera) and how far up. */
  where(): { x: number; z: number; yaw: number; pitch: number };
  /** Puts them there at once. */
  put(to: { x: number; z: number; yaw: number; pitch: number }): void;
  /** Draws one frame now. */
  frame(): void;
  /** Draws until so many frames in a row were whole, one after another as fast as the card goes, while the page draws none of its own. `held`: and the person's hand moves nothing. Whether it came to that. */
  frames(many: number, held?: boolean): Promise<boolean>;
  /** The place is another now, or its hour or day. */
  changed(): void;
  /** Called when the plan's named weather or light shafts changed. */
  onSkyChange?(weather: PlaceWeather | undefined, shafts: boolean, overSeconds?: number): void;
  /** Says something to the person that takes a while, until it is called with null. */
  saying(what: string | null): void;
}

const WIDE = 768, HIGH = 432, LETTERS = 140_000, SETTLE = 24;
/** A picture as text, coarser until it is short enough to send. */
function written(from: HTMLCanvasElement): Picture {
  for (const fine of [0.62, 0.5, 0.4, 0.3, 0.2, 0.1]) { const data = from.toDataURL("image/jpeg", fine).split(",")[1] ?? ""; if (data.length <= LETTERS || fine === 0.1) return { data, type: "image/jpeg" }; }
  throw new Error("no picture");
}
const sheet = (wide: number, high: number) => { const c = Object.assign(document.createElement("canvas"), { width: wide, height: high }); return { c, pen: c.getContext("2d")! }; };
/** All of a plan that its land is worked out of. */
const landOf = (p: Plan) => JSON.stringify({ ...p, sun: 0, sky: 0, views: 0, edits: 0, became: 0 });
const bare = ({ hand: _hand, ...state }: Chosen): Chosen => state;
const starts = (p: Plan) => JSON.stringify([p.seed, p.layout, p.pick, p.edits.filter((e) => e.do === "start")]);

export function createBench(first: Chosen, land: ReturnType<typeof surveyor>, host: Host) {
  const { place, grove, canvas, day } = host;
  let state = first;
  /** What the last change took (ms): to work the land out, to put it in, until it was whole, and in all. */
  const took = { lay: 0, swap: 0, whole: 0, all: 0 };

  // ---- A still of what is seen, over what is drawn ----
  let still: HTMLCanvasElement | null = null;
  const cover = () => {
    if (still) return;
    const { c, pen } = sheet(canvas.width, canvas.height);
    // (A canvas of the graphics card's can be read only in the task it was drawn in.)
    host.frame();
    pen.drawImage(canvas, 0, 0);
    c.className = "still";
    c.setAttribute("aria-hidden", "true");
    canvas.after(c);
    still = c;
  };
  const lift = async (ms: number) => {
    const c = still;
    still = null;
    if (!c) return;
    if (!document.hidden) { const fade = c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: "forwards" }); await Promise.race([fade.finished.catch(() => {}), new Promise((r) => setTimeout(r, ms + 300))]); }
    c.remove();
    c.width = c.height = 0;
  };

  // ---- Where one can stand ----
  const free = (x: number, z: number) => place.dry(x, z) && grove.posts.every((t) => Math.hypot(x - t.x, z - t.z) >= t.r) && (!grove.stones || [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]].every(([a, b]) => !(grove.stones!.topAt(x + a, z + b) > place.heightAt(x, z) + 0.35)));
  const spotBy = (x: number, z: number, most: number): [number, number] | null => { for (let q = 0; q <= most; q += 0.5) for (let i = 0, n = Math.max(1, Math.round(q * 6)); i < n; i++) { const a = (i / n) * Math.PI * 2, px = x + Math.sin(a) * q, pz = z - Math.cos(a) * q; if (free(px, pz)) return [px, pz]; } return null; };
  const posed = ([x, z, tx, tz, up]: readonly number[]) => ({ x, z, yaw: Math.atan2(x - tx, z - tz), pitch: (up * Math.PI) / 180 });
  const here = (): Here => { const { x, z, yaw } = host.where(); return { x, z, toward: -yaw }; };

  const show = async (next: Chosen) => {
    const from = performance.now(), plan = planOf(next), was = place.plan, moved = !place.whole || landOf(plan) !== landOf(was), sun = { ...day }, lit = { clock: next.hand?.clock ?? plan.sun.clock, date: next.hand?.date ?? plan.sun.date };
    // (A tree of the person's own is grown meanwhile. Where it cannot be, nothing is changed.)
    let said = false;
    const growing = (names: string) => { said = true; host.saying(`Growing ${names}. The first time this can take 40 seconds.`); };
    const [laid] = await Promise.all([moved ? land.lay(plan) : undefined, place.prepare(plan, growing)]).finally(() => { if (said) host.saying(null); }), ready = performance.now();
    if (laid) cover();
    const swap = performance.now();
    try { place.become(plan, laid); } catch (fault) { await lift(0); throw fault; }
    // (Where this leaves the hour as it was on the page, the person may have moved it since: then it is theirs.)
    if (lit.clock !== sun.clock) day.clock = lit.clock;
    if (lit.date !== sun.date) day.date = lit.date;
    if (plan.sky.cover !== was.sky.cover) day.cover = plan.sky.cover;
    if (plan.sky.seed !== was.sky.seed) day.seed = plan.sky.seed;
    const weatherChanged = plan.sky.weather !== was.sky.weather, shaftsChanged = Boolean(plan.sky.shafts) !== Boolean(was.sky.shafts);
    if (weatherChanged) day.weather = plan.sky.weather;
    if (shaftsChanged) day.shafts = Boolean(plan.sky.shafts);
    if (weatherChanged || shaftsChanged) host.onSkyChange?.(plan.sky.weather, Boolean(plan.sky.shafts), laid ? 0 : 12);
    host.changed();
    const at = host.where();
    if (starts(plan) !== starts(was)) host.put(posed(plan.views[0]));
    else if (laid && !free(at.x, at.z)) { const by = spotBy(at.x, at.z, 24); host.put(by ? { ...at, x: by[0], z: by[1] } : posed(plan.views[0])); }
    else if (laid) host.put(at);
    canvas.setAttribute("aria-label", place.says);
    const put = performance.now();
    await host.frames(laid ? 10 : 3);
    Object.assign(took, { lay: laid ? Math.round(ready - from) : 0, swap: Math.round(put - swap), whole: Math.round(performance.now() - put), all: Math.round(performance.now() - from) });
    if (laid) await lift(420);
    state = bare(next);
    history.replaceState(history.state, "", link(next));
  };

  const link = (of: Chosen) => { const quality = new URLSearchParams(location.search).get("quality"); return `${location.origin}${location.pathname}?${wordsFor(of)}${quality && /^\w{1,10}$/.test(quality) ? `&quality=${quality}` : ""}`; };

  /** What stands on the canvas, cut to a picture's shape. */
  const shot = (): Picture => {
    const { c, pen } = sheet(WIDE, HIGH);
    host.frame();
    const k = Math.min(canvas.width / WIDE, canvas.height / HIGH), w = WIDE * k, h = HIGH * k;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h, 0, 0, WIDE, HIGH);
    return written(c);
  };
  const HIDDEN = { why: "the page was not drawn; it may be hidden, or still opening" };
  /** From somewhere else. The person's own view stands still for about a second meanwhile: a still of it lies over what is drawn. */
  const elsewhere = async (to: ReturnType<typeof posed>): Promise<Picture | { why: string }> => {
    const back = host.where();
    cover();
    try { host.put(to); return (await host.frames(SETTLE, true)) ? shot() : HIDDEN; }
    finally { host.put(back); await host.frames(SETTLE, true); await lift(160); }
  };
  const picture = async (from: From): Promise<Picture | { why: string }> => {
    if (from === "map") { const { c, pen } = sheet(MAP, MAP); drawMap(pen, place.plan, place.ground, here()); return written(c); }
    if (from === "here") return (await host.frames(SETTLE)) ? shot() : HIDDEN;
    if (from === "start") return elsewhere(posed(place.plan.views[0]));
    const KNOWN = ["ahead", "right", "toward", "up"], WAYS = "\"here\", \"start\", \"map\", or { \"ahead\": 20, \"right\": -5, \"toward\": 0, \"up\": 0 }";
    if (!from || typeof from !== "object") return { why: `a picture is taken from ${WAYS}` };
    const wrong = Object.keys(from).find((k) => !KNOWN.includes(k)), [ahead = 0, right = 0, toward = 0, up = 0] = KNOWN.map((k) => (from[k] === undefined ? undefined : Number(from[k])));
    if (wrong || ![ahead, right, toward, up].every(Number.isFinite)) return { why: `a picture is taken from ${WAYS}` };
    const [x, z] = place.ground.at(ahead, right), by = spotBy(x, z, 10), turn = place.plan.stand.bearing + (toward * Math.PI) / 180;
    if (!by) return { why: "one cannot stand there: it is in the water, among trunks or outside the land one can walk on" };
    return elsewhere({ x: by[0], z: by[1], yaw: -turn, pitch: (Math.min(45, Math.max(-45, up)) * Math.PI) / 180 });
  };

  /** The person's own trees by name, as they lie on the shelf now, and those that stand here still. */
  const names = () => { const shelf = readShelf(); return [...shelf, ...(state.own ?? []).filter((k) => !keptAs(shelf, k.name))].map((k) => k.name); };
  /** What is there now, with the hour and the day where the person has moved them. */
  const now = (): Chosen => { const { clock, date } = place.plan.sun, hand = { ...(day.clock === clock ? {} : { clock: day.clock }), ...(day.date === date ? {} : { date: day.date }) }; return Object.keys(hand).length ? { ...state, hand } : state; };
  const bench: Bench<Chosen> = {
    page: "place", get words() { return wordsWith(names(), state.woods); }, about: ABOUT, state: now, with: (of, edits) => changed(of, edits, readShelf()), show,
    // (An hour that the person has moved since is theirs, and stays.)
    back({ before, after }) { const left = hourOf(after), was = hourOf(before), clock = day.clock === left.clock ? was.clock : day.clock, date = day.date === left.date ? was.date : day.date; return { ...before, hand: { clock, date } }; },
    tell(near, from) { const [x, z] = typeof from === "object" ? place.ground.at(Number(from.ahead) || 0, Number(from.right) || 0) : [NaN, NaN]; return tell(place.plan, place.ground, near, here(), day, names(), Number.isFinite(x) ? { x, z } : undefined); }, picture, link,
  };
  return { bench, took, land };
}
