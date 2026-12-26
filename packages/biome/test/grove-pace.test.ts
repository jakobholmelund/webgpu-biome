// The lab's grove holds an even rate and chooses its own level (lab/grove/pace.ts): tried here on pretended graphics cards and screens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS, type LevelName } from "../lab/grove/levels.ts";
import { COST, createPace } from "../lab/grove/pace.ts";

/** What Medium takes on a quiet M3 Max in the dearest view, all its dots drawn (ms). */
const M3_MAX = 6.3;

/** A graphics card `slower` times an M3 Max, a screen of `hertz`, and the page drawing on them. */
function play(o: { slower: number | ((s: number) => number); hertz: number; seconds: number; chosen?: LevelName; begins?: boolean; spike?: (frame: number) => number; costs?: Partial<Record<LevelName, number>> }) {
  const seen = { level: "medium" as LevelName, share: 0, changes: [] as { at: number; level: LevelName }[] };
  const pace = createPace({ use: (l) => { seen.level = l; seen.changes.push({ at: now / 1000, level: l }); }, share: (s) => { seen.share = s; } }, o.chosen ?? null);
  const slower = (s: number) => (typeof o.slower === "number" ? o.slower : o.slower(s));
  const cost = (level: LevelName, share: number) => { const part = share / LEVELS[level].share[1]; return M3_MAX * (o.costs?.[level] ?? COST[level]) * (0.6 + 0.4 * part * part) * slower(now / 1000); };
  let now = 0, free = 0, frame = 0;
  seen.share = pace.share; seen.level = pace.level;
  if (o.begins !== false) pace.begin(cost("medium", LEVELS.medium.share[1]) * 0.9);
  const shown: number[] = [], late: { done: number; ms: number }[] = [];
  for (let k = 1; k <= o.seconds * o.hertz; k++) {
    now = (k * 1000) / o.hertz;
    while (late.length && late[0].done <= now) pace.took(late.shift()!.ms);
    // (A browser hands out no refresh while two pictures still wait to be drawn.)
    if (free - now > 34) continue;
    if (!pace.due(now)) continue;
    const ms = cost(pace.level, pace.share) * (o.spike?.(frame) ?? 1), start = Math.max(free, now);
    frame++;
    free = start + ms;
    late.push({ done: free, ms });
    shown.push(Math.ceil(free / (1000 / o.hertz)) * (1000 / o.hertz));
  }
  const settled = shown.filter((t) => t > o.seconds * 500), between = settled.slice(1).map((t, i) => t - settled[i]);
  return { pace, seen, between, uneven: between.filter((g) => Math.abs(g - between[0]) > 0.5).length / Math.max(1, between.length) };
}

const near = (a: number, b: number, by: number) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);

test("every other refresh of a 120 Hz screen is drawn, and every one of a 60 Hz screen", () => {
  for (const hertz of [60, 120]) {
    const { pace, between, uneven } = play({ slower: 1, hertz, seconds: 20, chosen: "high" });
    near(pace.rate, 60, 0.5);
    near(between[0], 1000 / 60, 0.05);
    assert.equal(uneven, 0);
  }
});

test("a 144 Hz screen gets a rate it can keep", () => {
  const { pace, uneven } = play({ slower: 1, hertz: 144, seconds: 20, chosen: "medium" });
  near(pace.rate, 72, 0.5);
  assert.equal(uneven, 0);
});

test("High is chosen for an M3 Max, Medium for a MacBook Air, Low for a weak laptop, Ultra for a card twice as fast as an M3 Max", () => {
  const at = (slower: number) => { const { pace, uneven } = play({ slower, hertz: 60, seconds: 60 }); return [pace.level, Math.round(pace.rate), uneven]; };
  assert.deepEqual(at(1), ["high", 60, 0]);
  assert.deepEqual(at(2), ["medium", 60, 0]);
  assert.deepEqual(at(4.2), ["medium", 30, 0]);
  assert.deepEqual(at(7.5).slice(0, 2), ["low", 30]);
  assert.deepEqual(at(0.45), ["ultra", 60, 0]);
});

test("a level that was chosen is kept, at half the rate if it must be", () => {
  const { pace, seen, uneven } = play({ slower: 4.2, hertz: 60, seconds: 60, chosen: "medium" });
  assert.equal(pace.level, "medium");
  assert.equal(Math.round(pace.rate), 30);
  assert.deepEqual(seen.changes, []);
  assert.equal(uneven, 0);
});

test("fewer dots are drawn before anything else is given up, and never fewer than the level's least", () => {
  const { pace, uneven } = play({ slower: 1.25, hertz: 60, seconds: 40, chosen: "high" });
  near(pace.rate, 60, 0.5);
  assert.ok(pace.share < LEVELS.high.share[1] && pace.share >= LEVELS.high.share[0], String(pace.share));
  assert.ok(uneven < 0.02, String(uneven));
});

test("it comes down when something else takes the graphics card, goes up again after, and is not up and down all the time", () => {
  const { pace, seen } = play({ slower: (s) => (s > 30 && s < 60 ? 3 : 1), hertz: 120, seconds: 240 });
  assert.equal(pace.level, "high");
  assert.ok(seen.changes.some((c) => c.at > 30 && c.at < 60 && c.level === "medium"));
  assert.ok(seen.changes.length < 8, String(seen.changes.length));
});

test("what cannot be held is not tried over and over", () => {
  // (A card on which High ought to fit, and takes half as long again.)
  const { pace, seen } = play({ slower: 1, hertz: 60, seconds: 900, costs: { high: 3 } }), tries = seen.changes.filter((c) => c.level === "high");
  assert.ok(tries.length > 1 && tries.length < 7, String(tries.length));
  const waits = tries.slice(1).map((t, i) => t.at - tries[i].at);
  assert.ok(waits.every((w, i) => i === 0 || w > waits[i - 1] * 2), waits.join(" "));
  assert.equal(pace.level, "medium");
});

test("the dearer of frames that take turns has to fit", () => {
  const { pace, uneven } = play({ slower: 1, hertz: 60, seconds: 30, chosen: "high", spike: (f) => (f % 2 ? 1.18 : 0.82) });
  near(pace.rate, 60, 0.5);
  assert.ok(uneven < 0.02, String(uneven));
});
