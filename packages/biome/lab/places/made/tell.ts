// A made place in words, enough to work on it without a picture: what an app is told when it looks (../../steer/desk.ts).
// Every number is read out of the plan and its land, and each place is told the way the edits take it (edits.ts).

import { FLORA_SPECIES, evalFloraSeason } from "webgpu-flora";
import { clockFace, dateFace, sunAtHour } from "../../grove/hours.ts";
import type { Edit, Words } from "../../steer/words.ts";
import { putStone } from "../stones.ts";
import { TAU } from "./chance.ts";
import { type Ground, LATITUDE, type Layout, type Plan, bouldersOf, dealtShapes, opening, shapesOf } from "./compose.ts";
import { FLOWERING } from "./edits.ts";
import { LEAVES, TRUNK, measure } from "./eye.ts";
import { kindsIn, sayOf, monthOf, wordsFor, woodsOf } from "./woods.ts";

/** Where somebody is on the land, and which way they look (radians from north toward east, as a stand's `bearing`). */
export interface Here { x: number; z: number; toward: number }
export interface Hour { clock: number; date: number }

const DEG = 180 / Math.PI, LEADS = ["lupins", "daisies", "cornflowers", "poppies", "lupins"], round = Math.round;
const IS: Readonly<Record<Layout, string>> = {
  across: "A mountain lake, seen across a meadow", shore: "The shore of a mountain lake, with the wood on the other hand", high: "A mountain lake, seen from a rise above it",
  tarn: "A small lake in a mountain wood", stream: "A slow stream through a mountain meadow", edge: "A mountain meadow, seen from the edge of the wood",
};
/** A shape's name as the edits of a plan have it. */
export function kindOf(shape: number, p: Pick<Plan, "own" | "woods">): string { const shapes = dealtShapes(p); return p.own[shape - shapes.length]?.name ?? Object.entries(kindsIn(p.woods)).find(([, id]) => id === shapes[shape].id)?.[0] ?? shapes[shape].id.replaceAll("_", " "); }
const turn = (angle: number) => ((angle * DEG + 540) % 360 + 360) % 360 - 180;
/** Which way, beside the way the place opens. */
const way = (angle: number) => { const d = round(turn(angle)), far = Math.abs(d); return far < 4 ? "straight ahead" : far > 176 ? "straight behind" : `${far} degrees to the ${d > 0 ? "right" : "left"}`; };

export interface Thing { id: string; says: string; x: number; z: number; /** Put there by an edit. */ byHand: boolean; /** To the person, to where one starts or to the spot asked about, whichever is nearest (m). */ away: number }
const metres = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
/** The trees and stones within `near` metres of the person, of the start, or of a spot that is looked from: first what was put there by hand, then all else, each the nearest first. */
export function thingsNear(plan: Plan, ground: Pick<Ground, "inland" | "pathAt">, near: number, here?: Here, spot?: { x: number; z: number }): Thing[] {
  const from = [plan.views[0].slice(0, 2), ...[here, spot].flatMap((p) => (p ? [[p.x, p.z]] : []))], away = (x: number, z: number) => Math.min(...from.map(([a, b]) => Math.hypot(x - a, z - b))), shapes = shapesOf(plan);
  const all: Thing[] = [
    ...plan.trees.map(({ id, x, z, shape, scale }) => ({ id, x, z, byHand: id.startsWith("t"), says: `${kindOf(shape, plan)}, ${round(shapes[shape].height * scale)} m high`, away: away(x, z) })),
    ...plan.stones.map((s) => { const { kind, wide } = putStone(s, plan.seed * 13); return { id: s.id, x: s.x, z: s.z, byHand: s.id.startsWith("r"), says: `${kind}, ${metres(wide)} m wide`, away: away(s.x, s.z) }; }),
    ...bouldersOf(plan, ground).map(({ name, x, z, kind, wide }) => ({ id: name, x, z, byHand: false, says: `${kind}, ${metres(wide)} m wide`, away: away(x, z) })),
  ];
  return all.filter((t) => t.away <= near).sort((a, b) => Number(b.byHand) - Number(a.byHand) || a.away - b.away);
}
/** How far off the wood begins toward `angle` (radians, 0 ahead, over 0 to the right), seen from a spot (`[ahead, right]`): its nearest tree within 20 degrees of that way with three more within 10 m of it. Null where there is none. */
export function woodToward(plan: Plan, ground: Pick<Ground, "ahead" | "aside">, angle: number, [f0, r0]: readonly [number, number] = [0, 0]): number | null {
  const there = plan.trees.map((t) => { const f = ground.ahead(t.x, t.z) - f0, r = ground.aside(t.x, t.z) - r0; return { ...t, far: Math.hypot(f, r), off: Math.abs(turn(Math.atan2(r, f) - angle)) }; }).filter((t) => t.off <= 20).sort((a, b) => a.far - b.far);
  return there.find((t) => { let n = 0; for (const o of plan.trees) if (Math.hypot(o.x - t.x, o.z - t.z) < 10) n++; return n > 3; })?.far ?? null;
}
/** The nearest water: how far from a spot (`[ahead, right]`; the first one), and which way. */
export function nearestWater(ground: Ground, [f0, r0]: readonly [number, number] = [0, 0]): { far: number; angle: number } | null {
  for (let far = 1; far < 240; far++) for (let i = 0; i < 180; i++) { const angle = (i / 180) * TAU; if (ground.inland(...ground.at(f0 + Math.cos(angle) * far, r0 + Math.sin(angle) * far)) < 0) return { far, angle }; }
  return null;
}
/** Where the water begins and ends on the line from the first spot (`f` along it, `r` beside it). */
export function waterOn(ground: Ground, at: (v: number) => [number, number], from: number, to: number): [number, number] | null {
  let begins = NaN;
  for (let v = from; v <= to; v += 0.5) { const wet = ground.inland(...at(v)) < 0; if (wet && Number.isNaN(begins)) begins = v; if (!wet && !Number.isNaN(begins)) return [begins, v]; }
  return Number.isNaN(begins) ? null : [begins, to];
}

/** An edit in plain words, without what is as usual. */
const plainly = (words: Words, { do: name, ...given }: Edit) => `${name} ${Object.entries(given).filter(([k, v]) => v !== words[name]?.args[k]?.usual).map(([k, v]) => `${k} ${Array.isArray(v) ? v.map((p) => `[${p.join(", ")}]`).join(" ") : v}`).join(", ")}`.trim();

/** `near`: name each tree and stone within so many metres. `spot`: of there too, beside the person and the start. `here`: the person. `now`: the hour and the day as they stand on the page, where the person has moved them. `own`: the names of the trees the person has kept in the studio. At most 2,500 characters. */
export function tell(plan: Plan, ground: Ground, near = 0, here?: Here, now: Hour = plan.sun, own: readonly string[] = [], from?: { x: number; z: number }): string {
  const { at, ahead, aside } = ground, { bearing } = plan.stand, [sx, sz, tx, tz] = plan.views[0], spot = (x: number, z: number) => `${round(ahead(x, z)) || 0},${round(aside(x, z)) || 0}`, share = (v: number) => `${round(v * 100)}%`;
  /** Where one starts, and whether that is no longer the first spot. */
  const begin = [ahead(sx, sz), aside(sx, sz)] as const, moved = Math.hypot(...begin) > 2, foot = moved ? begin : ([0, 0] as const);
  const [ex, up, sz_] = sunAtHour(now.clock, now.date, { latitude: LATITUDE, turn: plan.sun.turn }), high = Math.asin(up) * DEG, face = dateFace(now.date);
  const woods = woodsOf(plan.woods), words = wordsFor(plan.woods);
  const said: string[] = [
    `${woods ? sayOf(woods, plan.layout, monthOf(now.date)) : IS[plan.layout]} (seed ${plan.seed}${woods ? `, woods ${woods.name}` : ""}, layout ${plan.layout}, wood ${plan.wood}, flowers ${plan.flowers}). It is ${clockFace(now.clock)} on ${face}. Clouds take ${share(plan.sky.cover)} of the sky, mist ${round(plan.sky.mist * 100) / 100} of 1.${plan.sky.weather ? ` Weather: ${plan.sky.weather}.` : ""}${plan.sky.shafts ? " Light shafts are on." : ""}`,
    "Places are told as ahead,right: metres from the spot where the place first opened, looking the way it opened. Less than 0 is behind, or to the left. "
      + (moved ? "Where only a distance and a way are told, they are from where one starts now, beside the way the place first opened." : "Left and right below are as seen from there too."),
    `One starts at ${spot(sx, sz)}, looking ${way(Math.atan2(tx - sx, -(tz - sz)) - bearing)}.${here ? ` The person is at ${spot(here.x, here.z)}, looking ${way(here.toward - bearing)}.` : ""}`,
    `The sun ${high < 0 ? "is down" : `stands ${round(high)} degrees high, ${way(Math.atan2(ex, -sz_) - bearing)}`}.`,
  ];

  const water = plan.layout === "edge" ? null : nearestWater(ground, foot);
  if (!water) said.push("There is no water.");
  else {
    const over = waterOn(ground, (f) => at(foot[0] + f, foot[1]), 0, 700), wet = at(foot[0] + Math.cos(water.angle) * water.far, foot[1] + Math.sin(water.angle) * water.far), parts = [`The nearest water is ${water.far} m off, ${way(water.angle)}, at ${spot(...wet)}`];
    if (plan.layout === "stream") parts.push(`the stream goes through ${[0, 30, 60, 100].flatMap((f) => { const w = waterOn(ground, (r) => at(f, r), -80, 80); return w ? [`${f},${round((w[0] + w[1]) / 2)}`] : []; }).join(" then ")}, ${round(2 * plan.water.winds[4])} m wide`);
    else if (over) parts.push(`straight ahead it begins at ${round(over[0])} m and ends at ${round(over[1])} m`);
    if (plan.layout === "tarn" && over) { const w = waterOn(ground, (r) => at(foot[0] + (over[0] + over[1]) / 2, r), -170, 170); if (w) parts.push(`across it reaches from right ${round(w[0])} to right ${round(w[1])}`); }
    if (plan.water.isle) { const { x, z, long, wide } = plan.water.isle; parts.push(`an island with trees lies at ${spot(x, z)}, ${round(2 * long)} by ${round(2 * wide)} m`); }
    said.push(`${parts.join("; ")}.`);
  }
  const summits = plan.peaks.map((p) => ({ ...p, off: Math.atan2(aside(p.x, p.z), ahead(p.x, p.z)), far: Math.hypot(ahead(p.x, p.z), aside(p.x, p.z)) })).filter((p) => Math.abs(p.off) < TAU / 4).sort((a, b) => b.share - a.share);
  said.push(`Summits: ${summits.map((p, i) => `${i ? `one ${round((p.share / summits[0].share) * 100) / 100} as high` : "the highest"} ${way(p.off)}, ${round(p.far / 10) * 10} m off`).join("; ")}.`);
  if (plan.path.length < 2) said.push("There is no path.");
  else { const by = [0.1, 0.3, 0.5, 0.7, 0.9].map((q) => plan.path[Math.floor(q * (plan.path.length - 1))]); said.push(`The path goes by ${by.map(([x, z]) => spot(x, z)).join(" then ")}.`); }
  const wood = ([["ahead", 0], ["to the right", 1], ["behind", 2], ["to the left", 3]] as const).map(([name, q]) => { const far = woodToward(plan, ground, (q * TAU) / 4, foot); return far === null ? `nowhere ${name}` : `${round(far)} m ${name}`; }), many = new Map<string, number>();
  for (const t of plan.trees) { const kind = kindOf(t.shape, plan); many.set(kind, (many.get(kind) ?? 0) + 1); }
  said.push(`The wood begins ${wood.join(", ")}. ${plan.trees.length} trees stand here: ${[...many].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(", ")}.${own.length ? ` The person's own trees that can be planted: ${own.join(", ")}.` : ""}`);
  const { drift, heads, sown } = plan, patches = sown.slice(-8).map((p) => `${p.much ? p.kind : `${p.kind === "any" ? "no flowers" : `no ${p.kind}`}`} within ${round(p.r)} m of ${spot(p.x, p.z)}`);
  const out = now.date >= FLOWERING[0] && now.date <= FLOWERING[1], [lead, with_] = woods ? Object.entries(woods.leads)[drift.leads] : ["", {}];
  /** In other woods each of them has its own weeks. */
  const flowers = (id: string) => { const s = evalFloraSeason(FLORA_SPECIES[id as keyof typeof FLORA_SPECIES].season, now.date); return s.bloom * s.scale > 0.4; }, open = Object.keys(with_).filter(flowers);
  const leading = woods ? `${plainName(lead)} lead${open.length ? `, with ${open.map(plainName).join(" and ")} in flower` : `, but only their leaves on ${face}`}` : `${LEADS[drift.leads]} ${out ? "lead" : `lead, but only their leaves on ${face}, for all flowers here are out from ${dateFace(FLOWERING[0])} to ${dateFace(FLOWERING[1])}`}`;
  said.push(`In the meadow ${leading}, thickest in a drift of ${round(2 * drift.long)} by ${round(2 * drift.wide)} m round ${spot(drift.x, drift.z)}.${patches.length ? ` Sown by hand: ${patches.join("; ")}.` : ""}${heads.length ? ` Rock comes out of the shore at ${heads.map((h) => spot(h.x, h.z)).join(" and ")}.` : ""}`);
  const seen = opening(plan), m = measure(seen), leaves = seen.what.reduce((n, w) => n + (w === LEAVES || w === TRUNK ? 1 : 0), 0) / seen.what.length;
  said.push(`The picture it opens with is ${share(m.sky)} sky, ${share(m.water)} water, ${share(leaves)} trees, ${share(m.rock)} mountain; the rest is meadow. In its middle one sees ${round(m.deep)} m far.`);
  // (The last ten, or as many of them as leave room for what follows.)
  const { edits, became } = plan, told = edits.map((e, i) => `${i + 1}. ${short(plainly(words, e as Edit), 80)}: ${short(became[i].says.split(became[i].done ? /[,;] / : /; /)[0], 70)}`), left = MOST - (near > 0 ? 420 : 60) - said.join("\n").length;
  let last = Math.min(10, told.length);
  while (last > 3 && told.slice(-last).join("\n").length > left) last--;
  if (edits.length) said.push(`Changed so far (${edits.length}${last < edits.length ? `, the last ${last} here` : ""}):\n${told.slice(-last).join("\n")}`);
  if (near > 0) {
    const things = thingsNear(plan, ground, near, here, from), of = ["the start", ...(here ? ["the person"] : []), ...(from ? ["the spot of the picture"] : [])], head = `Within ${near} m of ${of.length > 1 ? `${of.slice(0, -1).join(", ")} or ${of.at(-1)}` : of[0]}`;
    if (!things.length) said.push(`${head} stands no tree and no large stone.`);
    else {
      // (As many as there is room for: whoever asks has the rest by asking for less far.)
      const lines: string[] = [], room = MOST - 190 - said.join("\n").length;
      for (let n = 0; lines.length < Math.min(40, things.length); lines.push(line(things[lines.length]))) { n += line(things[lines.length]).length + 1; if (n > room) break; }
      said.push(`${head}, ${things[0].byHand ? "first what was put here by hand, then the nearest first" : "nearest first"}${lines.length < things.length ? `, ${lines.length} of ${things.length}` : ""}:\n${lines.join("\n")}`);
    }
  }
  return said.join("\n");

  function line({ id, x, z, says }: Thing) { return `${id}: ${says}, at ${spot(x, z)}`; }
}
const plainName = (id: string) => id.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
const MOST = 2490, short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
