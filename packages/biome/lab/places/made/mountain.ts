// A mountain valley made from a number (compose.ts), to walk in: the lake's grounds, stones, plants, grasses and trees
// (../lake.ts) on a land, round a water and under summits of its own.

import * as THREE from "three/webgpu";
import { dice } from "webgpu-rocks/scanned";
import { standsOf } from "webgpu-trees";
import { type MountainRange, raiseRange } from "../../../src/index.ts";
import type { Placed } from "../../grove/layout.ts";
import { type Edit, spell, unspell } from "../../steer/words.ts";
import { type Kept, isKept, keptAs } from "../../studio/kept.ts";
import type { Place } from "../index.ts";
import { GROUNDS, type Valley, farStand, standAt, valleyLand, woodAt } from "../lake.ts";
import { SHAPES } from "../lakeWood.ts";
import { type Changing, type Laid, type PlaceOf, layOut, makePlace } from "../make.ts";
import { type LaidRange, type RangeDress, bearingOf, createRange, layRange, noonOf, survey } from "../mountains.ts";
import { chance, clamp01, smooth } from "./chance.ts";
import { FLOWER_KINDS, LEADERS, MOUNTAINS, PLACE_WEATHERS, placeWords } from "./edits.ts";
import { type Choice, type Ground, LATITUDE, LAYOUTS, LIGHTS, type Layout, MOST_OWN, type OwnTree, SEASONS, type Plan, bedOf, compose, dealtShapes, groundOf, layoutFor, ownTree, pickFor, seasonFor, shapesOf, woodsFor } from "./compose.ts";
import type { Gardener } from "./own.ts";
import { WOODS, type Woods, farTree, monthOf, plantsOf, sayOf, wordsFor as wordsIn, woodsOf } from "./woods.ts";
import { clad, groundsFor, leavesOf, yearOf } from "./woodsLand.ts";

const FAR = 440;
/** The most trees and plants a place may have, whatever is changed in it: the graphics card's room for them is made once. */
const ROOM = { trees: 8700, plants: 42000 };
const SAYS: Readonly<Record<Layout, string>> = {
  across: "A mountain lake in June, seen across a meadow in flower", shore: "The shore of a mountain lake in June, with the wood on one hand", high: "A mountain lake in June, seen from a rise above it",
  tarn: "A small lake in a mountain wood in June", stream: "A slow stream through a mountain meadow in June", edge: "A mountain meadow in June, seen from the edge of the wood",
};

/** The land near by, and the mountains it goes over into from 300 m out. */
export function raiseLand(p: Plan, ground: Ground, range = raiseRange({ seed: p.seed * 7 + 41, x: 0, z: -250, side: 2660, top: 400, beds: 30, lean: 1.15, rivers: 1, land: ground.heightAt, rise: ground.rise })) {
  return { range, landAt: (x: number, z: number) => { const r = Math.hypot(x, z); if (r < 300) return ground.heightAt(x, z); const t = smooth(300, 420, r); return ground.heightAt(x, z) * (1 - t) + range.at(x, z) * t; } };
}

/** How far a trunk's foot goes into the ground: as deep as the slope falls away under it, and a hand more, or it is a post set on a hill. */
const footIn = ({ x, z }: { x: number; z: number }, r: number, landAt: (x: number, z: number) => number) => 0.09 + 0.12 * Math.min(1, r) + 1.6 * r * Math.min(1, Math.hypot(landAt(x + 0.5, z) - landAt(x - 0.5, z), landAt(x, z + 0.5) - landAt(x, z - 0.5)));
/** How big one of another wood's far trees is beside full-grown: most of them near it, a third young; at the water's edge, where there is light, half are no more than bushes. (All of a size, they are laid out like cabbages.) */
const farSize = (inland: number, young: number, luck: number) => (young < 0.32 + 0.3 * smooth(26, 10, inland) ? 0.24 + 0.34 * luck : 0.66 + 0.5 * luck);
const SPRUCE = SHAPES.findIndex((s) => s.id === "spruceTall"), YOUNG = SHAPES.findIndex((s) => s.id === "spruceYoung");
/** The plan's own trees, and past them the mountains' as far as one is more than a dot. */
export function plant(p: Plan, ground: Ground, landAt: (x: number, z: number) => number, range: MountainRange): Placed[] {
  const shapes = shapesOf(p), out: Placed[] = p.trees.map((t) => ({ ...t, y: landAt(t.x, t.z) - (p.woods ? footIn(t, shapes[t.shape].trunkRadius * t.scale, landAt) : 0.05) })), roll = dice(p.seed + 4711), near = new Map<number, Placed[]>(), cellOf = (x: number, z: number) => Math.floor(x / 8) * 4096 + Math.floor(z / 8);
  const free = (x: number, z: number, r: number) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) if (near.get(cellOf(x + a * 8, z + b * 8))?.some((t) => Math.hypot(t.x - x, t.z - z) < r)) return false; return true; };
  const stock = woodsOf(p.woods), { n, cell, x0, z0, heights } = range, lies = survey(range), here = out.length, lake = p.layout === "across" || p.layout === "shore" || p.layout === "high";
  const most = Math.min(stock ? 7800 : 6200, ROOM.trees - here);
  for (let tries = 0; tries < (stock ? 110000 : 70000) && out.length < here + most; tries++) {
    const x = (roll() - 0.5) * 1800, z = -1000 + roll() * 1340, r = Math.hypot(x, z);
    if (Math.max(Math.abs(x), Math.abs(z)) < 187 || r > 940 || roll() > (stock ? smooth(860, 300, r) : smooth(1000, 560, r)) || (lake && ground.inland(x, z) < 7)) continue;
    const y = landAt(x, z), k = Math.round((z - z0) / cell) * n + Math.round((x - x0) / cell), [gx, gz] = lies.fall(k);
    // (Not on a slope that is turned away: it is not seen.)
    if (r > 420 && (gx * x + gz * z) / r < -0.12) continue;
    const thick = r > 420 ? woodAt(x, Math.min(z, -241), heights[k], 1 - 1 / Math.hypot(gx, 1, gz), -lies.near(k) / 12) : smooth(-1.1, -0.5, Math.sin(x * 0.021 + p.roll[0]) * Math.sin(z * 0.024 - p.roll[1]));
    // (Other woods: which tree it is, is asked first, for a beech stands wider than a spruce.)
    const kin = stock ? farTree(stock, y, chance(p.seed, 800, tries), chance(p.seed, 801, tries), Math.sin(x * 0.019 + p.roll[0]) * Math.sin(z * 0.023 - p.roll[1])) : -1, wide = stock ? farSize(ground.inland(x, z), chance(p.seed, 802, tries), chance(p.seed, 803, tries)) : 1;
    if (y < 0.6 || roll() > thick || !free(x, z, stock ? Math.max(2, 0.56 * wide * stock.shapes[kin].crownRadius) : 3.6)) continue;
    // (A wood's foot is in its own undergrowth, which is not drawn from so far: they stand a little into the ground instead.)
    const t = { x, z, y: y - (stock?.shapes[kin].far ? 0.09 * wide * stock.shapes[kin].height : 0.05), shape: stock ? kin : roll() < 0.16 ? YOUNG : SPRUCE, scale: stock ? wide * (1 - 0.35 * smooth(90, 150, y)) : (0.5 + 0.72 * roll() ** 1.4) * (1 - 0.45 * smooth(90, 150, y)), yaw: roll() * Math.PI * 2 }, c = cellOf(x, z);
    out.push(t);
    (near.get(c) ?? near.set(c, []).get(c)!).push(t);
  }
  farStand(out, here, range, landAt, most, p.seed + 4712, stock && ((t, y, pattern, tall, roll) => {
    Object.assign(t, { shape: farTree(stock, y, roll(), roll(), pattern), scale: Math.max(0.3, (0.55 + 0.6 * roll()) * tall * (1 - 0.5 * smooth(70, 170, y))) });
    return Math.max(2.6, 0.6 * t.scale * stock.shapes[t.shape].crownRadius);
  }));
  return out;
}

/** What may lead in the meadow: lupins, or one other kind and its company. How thick each stands in the drifts. */
const LEADS: readonly Readonly<Record<string, number>>[] = [{}, { oxeyeDaisy: 0.95, poppy: 0.5 }, { cornflower: 0.9, oxeyeDaisy: 0.4 }, { poppy: 0.9, cornflower: 0.25 }, {}];

export function valleyOf(p: Plan, ground: Ground): Valley {
  const { inland, pathAt, heightAt, at } = ground, { drift: d } = p, sin = Math.sin(d.turn), cos = Math.cos(d.turn), shift = [p.roll[0] * 97, p.roll[1] * 83] as const, much = 0.3 + 1.4 * p.flowers, stock = woodsOf(p.woods), lead = stock ? {} : LEADS[d.leads], lupin = Object.keys(lead).length === 0;
  const patch = (x: number, z: number, size: number) => clamp01(0.5 + 1.1 * Math.sin(((x + shift[0]) * 0.13 + 4.6) / size + 1.4 * Math.sin(((z + shift[1]) * 0.1 + 2.2) / size)) * Math.sin(((z + shift[1]) * 0.15 - 2.9) / size + 1.2 * Math.sin(((x + shift[0]) * 0.08 - 2.2) / size)));
  // One long drift from the walker's feet toward what there is to see, and more of them farther off.
  const drift = (x: number, z: number) => {
    const u = (x - d.x) * sin - (z - d.z) * cos, v = (x - d.x) * cos + (z - d.z) * sin, rho = Math.hypot(u / d.long, v / d.wide), rag = patch(x, z, 0.8), away = Math.hypot(x - p.stand.x, z - p.stand.z), i = inland(x, z);
    const own = smooth(1.2, 0.55, rho + 0.45 * (rag - 0.5)), others = 0.8 * smooth(0.34, 0.66, patch(x, z, 1.7)) * smooth(10, 22, away) * (1 - 0.8 * smooth(70, 105, away));
    return clamp01(much * Math.max(own, others)) * smooth(2.2 * p.water.beach, 5.5 * p.water.beach, i) * smooth(-0.25, -0.8, pathAt(x, z));
  };
  const lake = p.layout === "across" || p.layout === "shore" || p.layout === "high";
  return {
    ...bedOf(p, ground), heightAt, lupins: lupin ? drift : (x, z) => 0.1 * drift(x, z), stones: p.stones, middle: [p.stand.x, p.stand.z],
    lead, drift, turned: smooth(248, 282, p.sun.date), rest: lupin ? {} : { lupin: 0.3, lupinPink: 0.3, lupinWhite: 0.3 }, shift,
    water: p.layout === "edge" ? undefined : lake ? { x: 0, z: -185, width: 1400, depth: 750, shallow: [0.1, 0.27, 0.25], deep: [0.012, 0.1, 0.125] } : { x: 0, z: 0, width: 378, depth: 378, shallow: [0.095, 0.2, 0.165], deep: [0.014, 0.075, 0.075], murk: 0.3 },
    sown: p.sown.map(({ kind, ...patch }) => ({ ...patch, kinds: stock ? plantsOf(stock, kind) : FLOWER_KINDS[kind] })),
    life: { meadow: [[7, 3], [12, -5], [18, 6], [26, -9], [5, -3], [34, 4]].map(([f, r]) => at(f, r)).filter(([x, z]) => inland(x, z) > 3), edge: [] },
  };
}

/** The land of a plan as it is made (../make.ts), dressed as its woods have it, with the visitor's own trees among its shapes. */
function landWith(p: Plan, ground: Ground, landAt: (x: number, z: number) => number, skyline: PlaceOf["skyline"], stand: readonly Placed[]): PlaceOf {
  const valley = valleyOf(p, ground), land = clad(p, valley, valleyLand(valley, landAt, skyline, stand));
  return p.own.length ? { ...land, trees: { ...land.trees!, shapes: shapesOf(p) } } : land;
}

/** What of its mountains is drawn, and where wood stands on them. */
const DRAWN = { wood: standAt, from: FAR - 14, to: 1390 };
/** The rock is not the same in every valley: here cut into ribs, there laid in beds, grey or warm. */
const stoneOf = (p: Plan) => { const roll = dice(p.seed * 31 + 7); roll(); return { ribs: 0.2 + 0.8 * roll(), beds: 0.15 + 0.85 * roll(), warm: 0.2 + 0.6 * roll() }; };
const lookOf = (p: Plan): RangeDress => { const stock = woodsOf(p.woods); return { bare: 150, snow: 196, noon: noonOf({ latitude: LATITUDE, turn: p.sun.turn }, p.sun.date), stone: stoneOf(p), seed: p.seed, faces: bearingOf(p.views[0]), ...(stock && { leaves: leavesOf(stock) }) }; };
/** All of a plan that has to be worked out before it can be drawn, in plain numbers. */
export interface LaidValley extends Laid { range: LaidRange; /** Which mountains these are: the same words, the same mountains. */ mountains: string }
const raised = new Map<string, { range: MountainRange; drawn: LaidRange }>();
/** A few seconds of plain arithmetic, in a worker or here. The last few mountains are kept: most changes leave them as they are, and they take half the time. */
export function layValley(plan: Plan): LaidValley {
  const ground = groundOf(plan, true), mountains = JSON.stringify([plan.seed, plan.layout, plan.hand, plan.stand, plan.water, plan.swells, plan.roll, plan.peaks]), known = raised.get(mountains);
  const { range, landAt } = raiseLand(plan, ground, known?.range), drawn = known?.drawn ?? layRange(range, DRAWN), stand = plant(plan, ground, landAt, range);
  raised.delete(mountains);
  raised.set(mountains, { range, drawn });
  if (raised.size > 3) raised.delete(raised.keys().next().value!);
  const shapes = shapesOf(plan), sizes = stand.map(({ shape, scale }) => { const { height, crownRadius, crownBase, trunkRadius } = shapes[shape]; return { height: height * scale, crownRadius: crownRadius * scale, crownBase: crownBase * scale, trunkRadius: trunkRadius * scale }; });
  return { ...layOut(landWith(plan, ground, landAt, undefined, stand)), among: standsOf(stand.map((t) => t.x), stand.map((t) => t.z), sizes), range: drawn, mountains };
}

/** A made place: its land can be changed while somebody walks in it. */
export interface MadePlace extends Place {
  /** What is there now, and its land. */
  readonly plan: Plan; readonly ground: Ground;
  /** False where another land could not be put in to the end: what is drawn is then of neither, until one is. */
  readonly whole: boolean;
  /** Takes on another plan. `laid`: its land; without it all but the hour, the sky and where one stands is as it was. */
  become(plan: Plan, laid?: LaidValley): void;
  /** Grows what of the visitor's own trees a plan has and the place has not yet, while it goes on being drawn as it is. Before `become`. `growing`: called where that takes a while, with their names. */
  prepare(plan: Plan, growing?: (names: string) => void): Promise<void>;
}
/** The visitor's own trees that stand in a plan. */
const ownIn = (p: Plan): OwnTree[] => { const there = new Set(p.trees.map((t) => t.shape)), first = dealtShapes(p).length; return p.own.filter((_, i) => there.has(first + i)); };
const namesOf = (own: readonly OwnTree[]) => own.map((o) => o.name).join(" and ");
/** A plan without the trees that could not be grown: that is said where they were asked for. */
const planWithout = (p: Plan, failed: readonly { name: string; why: string }[]): Plan => ({
  ...p, trees: p.trees.filter((t) => !failed.some((f) => p.own[t.shape - dealtShapes(p).length]?.name === f.name)),
  became: p.became.map((b, i) => { const f = failed.find((f) => p.edits[i].do === "trees" && p.edits[i].kind === f.name); return f ? { done: false, says: `it could not be grown here: ${f.why}` } : b; }),
});
/** `lay`: works a plan's land out, away from the page where that can be (bench.ts). `garden`: grows the visitor's own trees (own.ts). */
export function placeOf(plan: Plan, lay: (plan: Plan) => Promise<LaidValley> = async (p) => layValley(p), garden?: Gardener): MadePlace {
  const stock = woodsOf(plan.woods), wind = new THREE.Vector3(), first = lay(plan), landOf = (p: Plan, ground: Ground) => landWith(p, ground, ground.heightAt, (o) => (range = createRange(o, drawn!, lookOf(p))), []);
  let ground = groundOf(plan), drawn: LaidRange | null = null, mountains = "", range: ReturnType<typeof createRange> | null = null, there: Changing | null = null;
  first.catch(() => {});
  const mine = ownIn(plan), own = garden && mine.length ? garden.grow(mine) : null;
  /** What the page reads of it: these fields are set anew where the place changes. */
  const about = (p: Plan) => ({
    plan: p, says: stock ? sayOf(stock, p.layout, monthOf(p.sun.date)) : SAYS[p.layout].replace("in June", `in ${monthOf(p.sun.date)}`),
    where: { latitude: LATITUDE, turn: p.sun.turn, beams: 0.5, mist: p.sky.mist, still: p.sky.asked, ...(stock && { season: yearOf(stock) }) }, opens: { clock: p.sun.clock, date: p.sun.date }, clouds: { cover: p.sky.cover, seed: p.sky.seed, ...(p.sky.weather ? { weather: p.sky.weather } : {}), ...(p.sky.shafts ? { shafts: true } : {}) }, views: p.views,
  });
  wind.set(0.9 * plan.hand, 0.4, 2);
  const place: MadePlace = {
    ...about(plan), ground, whole: true, day: [0, 24], year: stock?.year ?? [128, Math.max(262, plan.sun.date)], wind, heightAt: ground.heightAt, grounds: stock ? groundsFor(stock) : GROUNDS,
    dry: (x, z) => ground.inland(x, z) > -0.4 && Math.abs(x) < 126 && Math.abs(z) < 126,
    async make(renderer, clouds, light, telling) {
      telling("Raising the mountains");
      let laid = await first;
      if (own) telling(`Growing ${namesOf(mine)}, up to 40 seconds the first time`);
      const grown = await own;
      // (A place opens without a tree that does not grow, and says so to whoever asks.)
      if (grown?.failed.length) { console.warn(...grown.failed.map((f) => `${f.name}: ${f.why}`)); plan = planWithout(plan, grown.failed); laid = await lay(plan); Object.assign(place, about(plan)); }
      ({ range: drawn, mountains } = laid);
      return (there = await makePlace(landOf(plan, ground), renderer, clouds, wind, light, telling, { laid: Promise.resolve(laid), room: { ...ROOM, own: MOST_OWN.trees }, own: grown?.wood }));
    },
    async prepare(p, growing) {
      const wanted = ownIn(p);
      if (!there || !garden) { if (wanted.length) throw new Error("no tree of one's own can be grown here"); return; }
      const late = setTimeout(() => growing?.(namesOf(wanted.filter((o) => !garden.has(o.recipe)))), 700);
      try {
        const { wood, failed } = await garden.grow(wanted);
        if (failed.length) throw new Error(`${failed[0].name} could not be grown here: ${failed[0].why}`);
        await there.prepare(wood);
      } finally { clearTimeout(late); }
    },
    become(p, laid) {
      if (laid) {
        if (!there || !range) throw new Error("the place is not there yet");
        Object.assign(place, { whole: false });
        ground = groundOf(p);
        wind.set(0.9 * p.hand, 0.4, 2);
        there.become(landOf(p, ground), laid);
        if (laid.mountains !== mountains) { mountains = ""; range.become(lookOf(p), laid.range); mountains = laid.mountains; }
        Object.assign(place, { ground, heightAt: ground.heightAt, whole: true });
      }
      // (On the side turned from the sun at noon there is more snow.)
      range?.become(lookOf(p));
      Object.assign(place, about(p));
    },
  };
  return place;
}

// ---- Its address: `?seed=7&layout=tarn&wood=0.7&edit=clearing,12,-4,20&edit=trees,birch,20,-8,6` ----
// A tree of the visitor's own is in it whole, so that whoever is sent it has the tree too: `&tree=windy:Oak/1/lean,12&edit=trees,windy,14,0`.

/** A choice made: which of its tries is kept (`pick`), and the changes made since. `hand`: the hour and the day of the year where the person has moved them on the page. An address does not have them. */
export type Chosen = Choice & { pick: number; edits: readonly Edit[]; hand?: { clock?: number; date?: number } };
/** Changes a place may carry: more would make an address no one can send. */
export const MOST_KEPT = 60;
/** What an address asks for, and `&pick=2` for the try that was kept. What cannot be read in it is as if it were not there. */
export function choiceIn(query: URLSearchParams): Choice & { pick?: number } {
  const share = (name: string) => { const v = Number.parseFloat(query.get(name) ?? ""); return Number.isFinite(v) ? clamp01(v) : undefined; }, one = <T extends string>(name: string, of: readonly T[]) => of.find((o) => o === query.get(name));
  const seed = Math.abs(Math.trunc(Number(query.get("seed")))) % 1e6 || 0, pick = query.has("pick") ? Math.trunc(Number(query.get("pick"))) & 7 : undefined;
  const own = query.getAll("tree").slice(0, 2 * MOST_OWN.kinds).map((text) => ({ name: text.slice(0, text.indexOf(":")), recipe: text.slice(text.indexOf(":") + 1) })).filter((k, _, all) => isKept(k) && ownTree(k) !== null && keptAs(all, k.name) === k).slice(0, MOST_OWN.kinds);
  // (The woods are the number's where none are asked for. The mountains' own go without a name.)
  const asked = one("woods", WOODS) ?? woodsFor(seed), woods = asked === "mountain" ? undefined : asked, stock = woodsOf(woods), words = placeWords(own.map((k) => k.name), wordsIn(woods)), edits = query.getAll("edit").slice(0, 4 * MOST_KEPT).map((text) => unspell(words, text)).filter((e): e is Edit => !("why" in e)).slice(0, MOST_KEPT);
  const weather = one("weather", PLACE_WEATHERS), shafts = query.get("shafts") === "1" ? true : undefined;
  return { ...(own.length ? { own } : {}), seed, layout: one("layout", LAYOUTS), ...(woods && { woods }), season: one("season", SEASONS), light: one("light", LIGHTS), wood: share("wood"), flowers: share("flowers"), mountains: one("mountains", MOUNTAINS), leader: stock ? one("leader", Object.keys(stock.leads)) : one("leader", LEADERS), ...(weather && { weather }), ...(shafts && { shafts }), pick, edits };
}
/** What a number deals where nothing else is asked for, as `compose` has it. */
export const usually = (seed: number, woods?: Woods) => ({ layout: layoutFor(seed), wood: 0.5, flowers: 0.5, season: seasonFor(seed, woods), light: chance(seed, 61) < 0.4 ? "low" : "clear" }) as const;
const picks = new Map<string, number>();
/** `pickFor`, once for each number and layout: it looks at up to eight pictures. */
export function pickOf({ seed, layout = layoutFor(seed) }: Pick<Choice, "seed" | "layout">): number {
  const key = `${seed} ${layout}`, pick = picks.get(key) ?? pickFor({ seed, layout });
  picks.set(key, pick);
  return pick;
}
export const chosenIn = (query: URLSearchParams): Chosen => { const { pick, edits = [], ...choice } = choiceIn(query); return { ...choice, edits, pick: pick ?? pickOf(choice) }; };
/** The shortest words for an address that give the same place again. */
export function wordsFor({ edits, own = [], hand: _hand, ...choice }: Chosen): string {
  const said = [`seed=${choice.seed}`], usual = usually(choice.seed, choice.woods) as Record<string, unknown>;
  const stands = { ...choice, woods: choice.woods ?? "mountain" }; usual.woods = woodsFor(choice.seed);
  for (const key of ["layout", "woods", "wood", "flowers", "season", "light", "mountains", "leader", "weather"] as const) if (stands[key] !== undefined && stands[key] !== usual[key]) said.push(`${key}=${stands[key]}`);
  if (choice.shafts) said.push("shafts=1");
  if (choice.pick !== pickOf(choice)) said.push(`pick=${choice.pick}`);
  const words = placeWords(own.map((k) => k.name), wordsIn(choice.woods));
  return [...said, ...usedOf(own, edits).map((k) => `tree=${k.name}:${k.recipe}`), ...edits.map((e) => `edit=${spell(words, e)}`)].join("&");
}
/** Those of the visitor's trees that some edit plants. */
export const usedOf = (own: readonly Kept[], edits: readonly Edit[]): Kept[] => own.filter((k) => edits.some((e) => e.do === "trees" && e.kind === k.name));
export const planOf = ({ pick, hand, ...choice }: Chosen): Plan => compose(choice, pick, hand);
export const planIn = (query: URLSearchParams): Plan => planOf(chosenIn(query));
