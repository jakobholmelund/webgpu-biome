import assert from "node:assert/strict";
import test from "node:test";
import { type AutoState, QUALITIES, RUNGS, feedAuto, restAuto, rungOf, slowness, startAuto } from "../src/quality.ts";

/** Pretends to be a card: what high takes at a time, how slow the card runs, what the rungs truly take. Gives every change of rung. */
function run(seconds: number, high: (t: number) => number, { every = 4 / 60, slow = (_: number) => 1, told = slow, truly = RUNGS.map((r) => r.cost), budget = 4, state = startAuto({ budget }), from = 0 } = {}) {
  const changes: { t: number; to: number }[] = [];
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; };
  for (let t = from; t < from + seconds; t += every) {
    // (Chrome rounds to a tenth of a millisecond.)
    const ms = Math.round((high(t) * truly[state.rung] * slow(t) * (1 + 0.1 * noise()) + 0.1 * noise()) * 10) / 10, next: AutoState = feedAuto(state, { time: t, ms, slow: told(t) });
    if (next.rung !== state.rung) changes.push({ t, to: next.rung });
    assert.ok(next.rung <= QUALITIES.high);
    state = next;
  }
  return { state, changes };
}

test("it starts at high and stays there on a card that is fast enough", () => {
  assert.equal(startAuto().rung, rungOf("high")); assert.equal(startAuto().budget, 4);
  for (const ms of [0.1, 1.78, 2.72, 3.6, 4.2]) assert.deepEqual(run(300, () => ms).changes, [], `${ms} ms`);
});

test("a bad frame changes nothing, nor a bad second", () => {
  const high = (t: number) => (t % 5 < 4 / 60 ? 60 : 2.7);
  assert.deepEqual(run(300, high).changes, []);
  assert.deepEqual(run(60, (t) => (t > 20 && t < 21 ? 40 : 2.7)).changes, []);
  assert.deepEqual(run(60, (t) => (t > 20 && t < 23.5 ? 12 : 2.7)).changes, []);
});

test("a load put on gives one step down, taken off one step up", () => {
  for (const times of [2, 3, 5]) {
    const { changes } = run(300, (t) => (t > 60 && t < 180 ? 1.78 * times : 1.78));
    if (times === 2) { assert.deepEqual(changes, []); continue; }
    assert.equal(changes.length, 2, JSON.stringify(changes)); assert.equal(changes[1].to, 4);
    assert.ok(changes[0].t > 64 && changes[0].t < 72, `down at ${changes[0].t}`); assert.ok(changes[1].t > 188 && changes[1].t < 205, `up at ${changes[1].t}`);
  }
});

test("a card far too slow goes to the bottom and stays", () => {
  const { changes, state } = run(600, () => 40);
  assert.deepEqual(changes.map((c) => c.to), [0]); assert.equal(state.rung, 0);
});

test("a steady load never makes it swing, whatever it is", () => {
  for (let ms = 1; ms < 16; ms += 0.25) { const { changes } = run(600, () => ms); assert.ok(changes.length <= 1, `${ms} ms: ${JSON.stringify(changes)}`); }
});

test("a view that turns back and forth every few seconds does not pump it", () => {
  for (const half of [0.3, 1, 2, 3, 4.5, 7]) { const { changes } = run(600, (t) => (Math.floor(t / half) % 2 ? 7 : 2)); assert.ok(changes.length <= 1, `${half} s: ${JSON.stringify(changes)}`); }
});

test("where its guesses are wrong or the load comes and goes, it tries ever more seldom", () => {
  // High takes far more than the rungs below say: each try fails.
  const wrong = run(3600, () => 8, { truly: [0.1, 0.15, 0.2, 0.25, 1] }).changes;
  assert.ok(wrong.length <= 22, `${wrong.length}`); assert.ok(wrong.filter((c) => c.t > 1800).length <= 6, JSON.stringify(wrong));
  const comes = run(3600, (t) => (t % 60 < 30 ? 9 : 2)).changes;
  assert.ok(comes.filter((c) => c.t > 1800).length <= 7, JSON.stringify(comes));
  // Nor does it follow for ever a load that comes every minute and a half to three minutes, however short.
  for (const [each, long] of [[90, 12], [120, 12], [150, 75], [200, 100]]) { const n = run(3600, (t) => (t % each < long ? 9 : 2)).changes.length; assert.ok(n <= 22, `${long} s in ${each}: ${n}`); }
  // After an hour of that and then calm it is back within ten minutes and a bit.
  const calm = run(7200, (t) => (t < 3600 && t % 60 < 30 ? 9 : 2)).changes;
  assert.equal(calm.at(-1)!.to, 4); assert.ok(calm.at(-1)!.t < 3600 + 640, JSON.stringify(calm.at(-1)));
  // And once the load is truly gone it goes back up without sitting out its long wait.
  const { changes } = run(1000, (t) => (t < 900 ? 8 : 1), { truly: [0.1, 0.15, 0.2, 0.25, 1] });
  assert.equal(changes.at(-1)!.to, 4); assert.ok(changes.at(-1)!.t > 900 && changes.at(-1)!.t < 925, JSON.stringify(changes));
});

test("a card that idles slowly is not taken for a slow card", () => {
  assert.deepEqual(run(300, () => 1.78, { slow: (t) => (t % 40 < 20 ? 3 : 1) }).changes, []);
  assert.equal(run(60, () => 1.78, { slow: () => 3, told: () => 1 }).changes.length, 1, "nobody told it");
  assert.equal(slowness(3, 1), 3); assert.equal(slowness(0.8, 1), 1); assert.equal(slowness(90, 1), 6); assert.equal(slowness(1, 0), 1);
});

test("it works as well with a reading each frame, and with few", () => {
  for (const every of [1 / 240, 1 / 60, 4 / 30, 4 / 20]) { const { changes } = run(200, (t) => (t > 60 ? 8 : 2), { every }); assert.equal(changes.length, 1, `${every}`); assert.ok(changes[0].t < 74, `${changes[0].t}`); }
});

test("a card so slow that readings come seconds apart goes down too", () => {
  for (const ms of [150, 300, 600, 1500]) {
    let state = startAuto(), t = 0;
    for (; t < 60 && state.rung > 0; t += (4 * ms * RUNGS[state.rung].cost) / 1000) state = feedAuto(state, { time: t, ms: ms * RUNGS[state.rung].cost });
    assert.equal(state.rung, 0, `${ms} ms`);
  }
  // The same gaps with cheap clouds are a tab in the background, or somebody else's work.
  assert.deepEqual(run(300, () => 12, { every: 4 }).changes, []);
});

test("while the clock stands nothing is counted, and it never keeps more and more", () => {
  let state = feedAuto(startAuto(), { time: 5, ms: 9 });
  assert.equal(feedAuto(state, { time: 5, ms: 9 }), state);
  for (let i = 0; i < 3000; i++) state = feedAuto(state, { time: 5 + i * 1e-4, ms: 9 });
  assert.ok(state.readings.length <= 600, `${state.readings.length}`);
  state = startAuto(); for (let i = 0; i < 1000; i++) state = feedAuto(state, { time: i / 15, ms: undefined as never });
  assert.deepEqual(state, startAuto(), "a figure that never comes");
});

test("a pause, a clock set back and nonsense leave it where it stands", () => {
  const { state } = run(5.9, () => 9);
  assert.equal(state.rung, 4); assert.ok(state.windows.length > 0);
  assert.equal(feedAuto(state, { time: 500, ms: 9 }).windows.length, 0, "a hidden tab"); assert.equal(feedAuto(state, { time: 1, ms: 9 }).windows.length, 0, "set back");
  for (const bad of [{ time: Number.NaN, ms: 1 }, { time: 7, ms: Number.NaN }, { time: 7, ms: -1 }]) assert.equal(feedAuto(state, bad), state);
  const calm = restAuto(state); assert.equal(calm.rung, 4); assert.equal(calm.readings.length + calm.windows.length, 0);
  // The one it was given stays as it was.
  const frozen = Object.freeze({ ...state, readings: Object.freeze([...state.readings]), windows: Object.freeze([...state.windows]) }) as AutoState;
  assert.notEqual(feedAuto(frozen, { time: 6, ms: 9 }), frozen);
});

test("names and mistakes", () => {
  assert.equal(rungOf("ultra"), 5); assert.equal(rungOf("auto"), startAuto().rung); assert.ok(RUNGS.every((r, i) => i === 0 || (r.cost > RUNGS[i - 1].cost && r.steps > RUNGS[i - 1].steps && r.height >= RUNGS[i - 1].height)));
  assert.throws(() => rungOf("hihg" as never), /There is no quality "hihg"\. Did you mean "high"\? There are: auto, low/);
  assert.throws(() => rungOf("toString" as never), /There is no quality/);
  assert.throws(() => startAuto({ budget: 0 }), /`budget` must be milliseconds/);
});
