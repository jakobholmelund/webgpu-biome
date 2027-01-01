// A made place in words, in its address, and as its edits leave it (lab/places/made/tell.ts, mountain.ts, bench.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { clockFace, dateFace, sunAtHour } from "../lab/grove/hours.ts";
import { SHAPES } from "../lab/places/lakeWood.ts";
import { LATITUDE, LAYOUTS, LIGHTS, type Plan, bouldersOf, compose, groundOf, hourLike, opening } from "../lab/places/made/compose.ts";
import { putStone } from "../lab/places/stones.ts";
import { BENCH_WORDS, changed } from "../lab/places/made/bench.ts";
import { LEAVES, TRUNK, measure } from "../lab/places/made/eye.ts";
import { type Chosen, MOST_KEPT, chosenIn, layValley, pickOf, planOf, usually, wordsFor } from "../lab/places/made/mountain.ts";
import { type Here, kindOf, tell } from "../lab/places/made/tell.ts";
import { type Edit, readEdit } from "../lab/steer/words.ts";

const seeds = Array.from({ length: 24 }, (_, i) => i + 1), DEG = 180 / Math.PI;
const edit = (e: Record<string, unknown>): Edit => { const read = readEdit(BENCH_WORDS, e); if ("why" in read) throw new Error(String(read.why)); return read as Edit; };
const chosen = (seed: number, more: Partial<Chosen> = {}): Chosen => ({ seed, pick: pickOf({ seed, layout: more.layout }), edits: [], ...more });
const after = (state: Chosen, ...edits: Record<string, unknown>[]) => changed(state, edits.map(edit));
const bare = (p: Plan) => JSON.stringify({ ...p, edits: 0, became: 0 });
const numbers = (text: string) => [...text.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
/** Every one of them, or the test says what it looked for. */
const read = (text: string, as: RegExp): string[] => { const m = text.match(as); assert.ok(m, `${as} in:\n${text}`); return m.slice(1); };

test("what is told of a place is what its plan has", () => {
  for (const seed of seeds) {
    const state = chosen(seed), p = planOf(state), g = groundOf(p), start = p.views[0], here: Here = { x: p.stand.x + 4, z: p.stand.z - 1, toward: p.stand.bearing - 0.6 }, said = tell(p, g, 25, here), about = `seed ${seed}`;
    const f = (x: number, z: number) => g.ahead(x, z), r = (x: number, z: number) => g.aside(x, z), close = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${about}: ${what}, ${a} and ${b}`);
    const turned = (d: number) => ((d + 540) % 360 + 360) % 360 - 180, angleIn = (text: string) => { if (/straight ahead/.test(text)) return 0; if (/straight behind/.test(text)) return 180; const [d, hand] = read(text, /(\d+) degrees to the (right|left)/); return hand === "right" ? Number(d) : -Number(d); };
    assert.ok(said.length <= 2500, `${about}: ${said.length} characters`);
    assert.ok(!/NaN|undefined|Infinity|null/.test(said), said);
    assert.ok(said.includes(`seed ${seed}, layout ${p.layout}, wood 0.5, flowers 0.5`));
    assert.ok(said.includes(`It is ${clockFace(p.sun.clock)} on ${dateFace(p.sun.date)}.`));
    close(Number(read(said, /Clouds take (\d+)%/)[0]), p.sky.cover * 100, 0.5, "clouds");

    // Where one starts, the person, and the sun.
    const [sf, sr] = numbers(read(said, /One starts at ([-\d,]+)/)[0]), [pf, pr] = numbers(read(said, /The person is at ([-\d,]+)/)[0]);
    close(sf, f(start[0], start[1]), 0.51, "start ahead"); close(sr, r(start[0], start[1]), 0.51, "start right"); close(pf, f(here.x, here.z), 0.51, "person ahead"); close(pr, r(here.x, here.z), 0.51, "person right");
    close(angleIn(read(said, /The person is at [-\d,]+, looking ([^.]+)/)[0]), -0.6 * DEG, 0.6, "person's look");
    const [x, up, z] = sunAtHour(p.sun.clock, p.sun.date, { latitude: LATITUDE, turn: p.sun.turn }), sun = read(said, /The sun stands (\d+) degrees high, ([^.]+)/);
    close(Number(sun[0]), Math.asin(up) * DEG, 0.51, "sun's height"); close(turned(angleIn(sun[1]) - (Math.atan2(x, -z) - p.stand.bearing) * DEG), 0, 4, "sun's way");

    // Water: wet where it is said to be, dry nearer by.
    if (p.layout === "edge") { assert.ok(said.includes("There is no water.")); for (let i = 0; i < 40; i++) assert.ok(g.inland(...g.at(Math.cos(i) * i * 4, Math.sin(i) * i * 4)) > 0); }
    else {
      const [far, dir] = read(said, /The nearest water is (\d+) m off, ([^;.]+)/), d = Number(far), a = angleIn(dir) / DEG;
      assert.ok([-3, -2, -1, 0, 1, 2, 3].some((b) => g.inland(...g.at(Math.cos(a + b / DEG) * (d + 0.6), Math.sin(a + b / DEG) * (d + 0.6))) < 0), `${about}: water ${d} m off, ${dir}`);
      for (let q = 1; q < d - 1.5; q += 1.5) for (let i = 0; i < 90; i++) assert.ok(g.inland(...g.at(Math.cos(i / 14.3) * q, Math.sin(i / 14.3) * q)) >= -0.05, `${about}: water ${q} m off already`);
      const over = said.match(/straight ahead it begins at (\d+) m and ends at (\d+) m/);
      if (over) { assert.ok(g.inland(...g.at(Number(over[1]) + 1.5, 0)) < 0 && g.inland(...g.at(Number(over[1]) - 1.5, 0)) > 0, `${about}: near shore`); assert.ok(g.inland(...g.at(Number(over[2]) - 1.5, 0)) < 0, `${about}: far shore`); }
      assert.equal(/an island/.test(said), Boolean(p.water.isle));
      if (p.water.isle) { const [a, b, long, wide] = numbers(read(said, /an island with trees lies at ([^;.]+)/)[0]); close(a, f(p.water.isle.x, p.water.isle.z), 0.51, "island"); close(b, r(p.water.isle.x, p.water.isle.z), 0.51, "island"); close(long, 2 * p.water.isle.long, 0.51, "island's length"); close(wide, 2 * p.water.isle.wide, 0.51, "island's width"); }
      if (p.layout === "stream") for (const at of read(said, /the stream goes through ([-\d, then]+), \d+ m wide/)[0].split(" then ")) { const [a, b] = numbers(at); assert.ok(g.inland(...g.at(a, b)) < 0, `${about}: the stream is not at ${at}`); }
      if (p.layout === "tarn") { const [a, b] = read(said, /across it reaches from right (-?\d+) to right (-?\d+)/).map(Number); const [n, m] = read(said, /begins at (\d+) m and ends at (\d+) m/).map(Number); assert.ok(g.inland(...g.at((n + m) / 2, a + 2)) < 0 && g.inland(...g.at((n + m) / 2, b - 2)) < 0, `${about}: the tarn's sides`); }
    }

    // Summits: each where a peak of the plan is, the highest first.
    const summits = read(said, /Summits: (.+)\./)[0].split("; "), ways = p.peaks.map((k) => ({ share: k.share, off: Math.atan2(r(k.x, k.z), f(k.x, k.z)) * DEG, far: Math.hypot(f(k.x, k.z), r(k.x, k.z)) })).filter((k) => Math.abs(k.off) < 90).sort((a, b) => b.share - a.share);
    assert.equal(summits.length, ways.length);
    summits.forEach((s, i) => { close(angleIn(s), ways[i].off, 4, "summit's way"); close(numbers(s).at(-1)!, ways[i].far, 5.1, "summit's distance"); if (i) close(numbers(s)[0], ways[i].share / ways[0].share, 0.006, "summit's height"); });

    // The path, the wood, the flowers.
    for (const at of said.match(/The path goes by ([^.]+)\./)?.[1].split(" then ") ?? []) { const [a, b] = numbers(at); assert.ok(g.pathAt(...g.at(a, b)) > -1.2, `${about}: no path at ${at}`); }
    assert.equal(/There is no path/.test(said), p.path.length < 2);
    const [wood, all] = read(said, /The wood begins ([^.]+)\. (\d+) trees stand here/);
    assert.equal(Number(all), p.trees.length);
    for (const [i, name] of ["ahead", "to the right", "behind", "to the left"].entries()) {
      const part = wood.split(", ")[i], there = p.trees.map((t) => ({ t, far: Math.hypot(f(t.x, t.z), r(t.x, t.z)), off: Math.abs(turned(Math.atan2(r(t.x, t.z), f(t.x, t.z)) * DEG - i * 90)) })).filter((t) => t.off <= 20 && p.trees.filter((o) => Math.hypot(o.x - t.t.x, o.z - t.t.z) < 10).length > 3);
      assert.ok(part.endsWith(name), part);
      if (/nowhere/.test(part)) assert.equal(there.length, 0); else close(numbers(part)[0], Math.min(...there.map((t) => t.far)), 0.51, `wood ${name}`);
    }
    for (const [, n, kind] of said.matchAll(/(\d+) (spruce|youngSpruce|pine|birch|slimBirch)\b(?=[,.])/g)) assert.equal(Number(n), p.trees.filter((t) => kindOf(t.shape, p) === kind).length, `${about}: ${kind}`);
    const [long, wide, da, db] = numbers(read(said, /thickest in a drift of ([^.]+)\./)[0]);
    close(long, 2 * p.drift.long, 0.51, "drift"); close(wide, 2 * p.drift.wide, 0.51, "drift"); close(da, f(p.drift.x, p.drift.z), 0.51, "drift"); close(db, r(p.drift.x, p.drift.z), 0.51, "drift");

    // The picture it opens with.
    const seen = opening(p), m = measure(seen), [sky, water, trees, rock, deep] = numbers(read(said, /The picture it opens with is (.+)\./)[0]);
    close(sky, m.sky * 100, 0.51, "sky"); close(water, m.water * 100, 0.51, "water"); close(trees, (seen.what.filter((w) => w === LEAVES || w === TRUNK).length / seen.what.length) * 100, 0.51, "trees seen"); close(rock, m.rock * 100, 0.51, "rock"); close(deep, m.deep, 0.51, "how far one sees");

    // What stands near: all of it, by its name, where it is, the nearest first.
    const near = [...said.matchAll(/^(\S+): (.+), at (-?\d+),(-?\d+)$/gm)], away = (x: number, z: number) => Math.min(Math.hypot(x - start[0], z - start[1]), Math.hypot(x - here.x, z - here.z)), boulders = new Map(bouldersOf(p, g).map((b) => [b.name, b])), things = [...p.trees, ...p.stones, ...[...boulders.values()].map((b) => ({ ...b, id: b.name }))].filter((t) => away(t.x, t.z) <= 25);
    // (All of them, or as many as there is room for: then it says how many there are.)
    const cut = /nearest first, (\d+) of (\d+):/.exec(said);
    if (cut) { assert.deepEqual([near.length, things.length], [Number(cut[1]), Number(cut[2])], about); assert.ok(near.length >= 15, `${about}: ${near.length}`); } else assert.equal(near.length, things.length, about);
    let last = 0;
    for (const [, id, what, a, b] of near) {
      const t = things.find((t) => t.id === id)!;
      assert.ok(t, `${about}: ${id}`);
      close(Number(a), f(t.x, t.z), 0.51, id); close(Number(b), r(t.x, t.z), 0.51, id);
      if ("shape" in t) { assert.ok(what.startsWith(`${kindOf(t.shape, p)}, `)); close(numbers(what)[0], SHAPES[t.shape].height * t.scale, 0.51, `${id}'s height`); } else close(numbers(what)[0], "wide" in t ? t.wide : putStone(t, p.seed * 13).wide, 0.051, `${id}'s width`);
      assert.ok(away(t.x, t.z) >= last - 1e-9);
      last = away(t.x, t.z);
    }
  }
});

test("however much was changed, what is told stays short and says what became of it", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ do: "trees", kind: "birch", ahead: 4 + i * 2, right: i % 2 ? 9 : -9, count: 5 })), { state } = after(chosen(11), ...many, { do: "clearing", ahead: 12, right: -4 }), p = planOf(state), said = tell(p, groundOf(p), 120);
  assert.ok(said.length <= 2500, `${said.length} characters`);
  assert.match(said, new RegExp(`Changed so far \\(${p.edits.length}, the last 10 here\\)`));
  assert.ok(said.includes(`${p.edits.length}. clearing ahead 12, right -4: ${p.became.at(-1)!.says}`));
  assert.match(said, /, \d+ of \d+:\n/);
  assert.match(tell(p, groundOf(p), 0), /^A small lake/);
  assert.ok(tell(p, groundOf(p), 0, undefined, { clock: 23.5, date: 168 }).includes("The sun is down."));
});

test("an address gives the same place again, in as few words as it takes", () => {
  for (const seed of seeds) {
    assert.equal(bare(compose({ seed }, 0)), bare(compose({ seed, ...usually(seed) }, 0)), `seed ${seed}: what is dealt without being asked for`);
    const plain = chosen(seed);
    assert.equal(wordsFor(plain), `seed=${seed}`);
    assert.equal(bare(planOf(chosenIn(new URLSearchParams(wordsFor(plain))))), bare(planOf(plain)));
    const other = LAYOUTS[seed % 6], { state } = after(plain, { do: "place", layout: other, wood: 0.35, mountains: "twins", leader: "poppies", season: "september", light: "low" }, { do: "clearing", ahead: 12, right: -4, across: 20 }, { do: "trees", kind: "birch", ahead: 20, right: -8, count: 6 }, { do: "path", points: [[-20, 3], [20, 5], [40, -8]] }, { do: "flowers", kind: "poppy", ahead: 9.5, right: 3 }, { do: "light", hour: 19.5, from: -40 }, { do: "stone", ahead: 9, right: 6, size: 1.4 }), words = wordsFor(state), back = chosenIn(new URLSearchParams(words));
    assert.equal(bare(planOf(back)), bare(planOf(state)), words);
    assert.equal(wordsFor(back), words);
    assert.ok(!/%|\s/.test(words) && words.length < 400, words);
  }
  assert.equal(wordsFor({ ...chosen(7), pick: (pickOf({ seed: 7 }) + 1) % 8 }), `seed=7&pick=${(pickOf({ seed: 7 }) + 1) % 8}`);
  // As others write it, and what cannot be read.
  const read = chosenIn(new URLSearchParams("seed=7&edit=clearing,12,-4,20&edit=nonsense&edit=trees,birch,20,-8,6&edit=trees,oak,1,1&edit=place,3&edit=clearing,x,1&mountains=four&leader=daisies"));
  assert.deepEqual(read.edits.map((e) => e.do), ["clearing", "trees"]);
  assert.equal(read.leader, "daisies");
  assert.equal(read.mountains, undefined);
  assert.equal(chosenIn(new URLSearchParams(`seed=7${"&edit=clearing,12,-4".repeat(500)}`)).edits.length, MOST_KEPT);
});

test("an edit takes the place of the one it hides, and of nothing else", () => {
  const start = chosen(11);
  const kinds = (s: Chosen) => s.edits.map((e) => e.do).join(" "), same = (a: Chosen, edits: Record<string, unknown>[]) => assert.equal(bare(planOf(a)), bare(compose({ ...start, edits: edits.map(edit) }, start.pick)));
  const twice = [{ do: "light", hour: 20 }, { do: "clearing", ahead: 30, right: 20 }, { do: "light", hour: 6 }], one = after(after(start, ...twice.slice(0, 2)).state, twice[2]).state;
  assert.equal(kinds(one), "clearing light"); same(one, twice);
  const halves = [{ do: "sky", clouds: 0.1 }, { do: "sky", mist: 0.9 }], both = after(after(start, halves[0]).state, halves[1]).state;
  assert.equal(kinds(both), "sky"); same(both, halves);
  const from = [{ do: "light", hour: 9, from: 30 }, { do: "light", hour: 12 }], apart = after(after(start, from[0]).state, from[1]).state;
  same(apart, from);
  const paths = [{ do: "path", points: [[0, 3], [20, 8]] }, { do: "path" }], none = after(after(start, paths[0]).state, paths[1]).state;
  assert.equal(kinds(none), "path"); same(none, paths);
  // What cannot be done leaves nothing behind.
  const { state, became } = after(start, { do: "remove", id: "w999999" }, { do: "sky", mist: 0.2 });
  assert.equal(kinds(state), "sky");
  assert.deepEqual(became.map((b) => b.done), [false, true]);
  // No more than the most.
  let full = start;
  for (let i = 0; i < 4; i++) full = after(full, ...Array.from({ length: 20 }, (_, k) => ({ do: "clearing", ahead: i * 5 + k, right: k }))).state;
  assert.equal(full.edits.length, MOST_KEPT);
  assert.match(after(full, { do: "clearing", ahead: 1, right: 1 }).became[0].says, /at most 60/);
});

test("another place is another place, and other words of the same one keep its changes", () => {
  const start = after(chosen(11), { do: "clearing", ahead: 12, right: -4 }, { do: "light", hour: 20, day: 200 }).state;
  const seed = after(start, { do: "place", seed: 23 });
  assert.equal(seed.state.edits.length, 0); assert.equal(seed.state.seed, 23); assert.equal(seed.state.pick, pickOf({ seed: 23 })); assert.match(seed.became[0].says, /the 2 changes made before are gone/);
  const layout = after(start, { do: "place", layout: "stream" }, { do: "sky", mist: 1 });
  assert.equal(layout.state.layout, "stream"); assert.deepEqual(layout.state.edits.map((e) => e.do), ["sky"]);
  const wood = after(start, { do: "place", wood: 0.9 });
  assert.equal(wood.state.edits.length, 2); assert.ok(planOf(wood.state).trees.length > planOf(start).trees.length);
  assert.deepEqual(after(start, { do: "place", season: "september" }).state.edits.map((e) => [e.do, e.hour, e.day]), [["clearing", undefined, undefined], ["light", hourLike(20, 200, planOf(after(start, { do: "place", season: "september" }).state).sun.date), undefined]]);
  assert.deepEqual(after(start, { do: "place", light: "low" }).state.edits.map((e) => e.do), ["clearing"]);
  assert.equal(after(start, { do: "place" }).became[0].done, false);
  assert.equal(after(start, { do: "place", seed: 11, wood: 0.5 }).became[0].done, false);
  assert.deepEqual(after(start, { do: "sky", mist: 1 }, { do: "place", seed: 4 }).became.map((b) => b.done), [false, true]);
  assert.equal(start.edits.length, 2);
});

test("the hour the person has set by hand is theirs until the light is asked for", () => {
  const start = { ...chosen(7), hand: { clock: 13.25 } }, one = after(start, { do: "trees", kind: "birch", ahead: 12, right: -6 }).state;
  assert.deepEqual(one.hand, { clock: 13.25 });
  assert.equal(wordsFor(one), "seed=7&edit=trees,birch,12,-6");
  const from = after(start, { do: "light", from: 40 }).state;
  assert.deepEqual([from.hand, from.edits.map((e) => e.hour)], [undefined, [13.25]]);
  assert.equal(after(start, { do: "place", light: LIGHTS.find((l) => l !== usually(7).light)! }).state.hand, undefined);
  assert.equal(after(start, { do: "place", seed: 8 }).state.hand, undefined);
  // (The mist is not seen while the sun is high: but it is evening now.)
  const mist = (s: Chosen) => after(s, { do: "sky", mist: 0.8 }).became[0].says;
  assert.match(mist({ ...chosen(7), light: "clear" }), /only while the sun is lower/); assert.doesNotMatch(mist({ ...chosen(7), light: "clear", hand: { clock: 20 } }), /only while/);
});

test("a land laid out again on the mountains that are kept is the same land", () => {
  const plan = planOf(chosen(11)), a = layValley(plan), b = layValley(plan);
  assert.equal(a.mountains, b.mountains);
  assert.ok(a.range === b.range);
  for (const k of ["heights", "ids", "field", "marks", "plants"] as const) assert.deepEqual(a[k], b[k]);
  assert.equal(a.stand.length, a.among!.length);
  const hill = layValley(planOf(after(chosen(11), { do: "hill", ahead: 20, right: 40 }).state));
  assert.notEqual(hill.mountains, a.mountains);
});
