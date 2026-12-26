// Each plant's three shapes are one plant. What a plainer shape leaves out, it throws the dice for all the same: one throw that only the
// near shape makes moves everything after it, and the plant turns into another one as you walk up to it.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Known to be out of step: their own branch is putting them right. Whoever merges that takes them out here.
const KNOWN = new Set(["poppy", "lupin", "fireweed", "marshMarigold"]);

// A grower makes a new stream of dice with `fork`. Here `fork` asks the dice first, so that the watched ones below can say whose stream it
// is. (The source is changed on its way into this process alone; no file is written, and the package has nothing in it for this.)
const hooks = registerHooks({
  load(url, context, next) {
    const got = next(url, context);
    if (!url.endsWith("/src/herbPen.ts")) return got;
    const source = String(got.source), asking = source.replace(/export const fork = \(dice: \(\) => number\) => /, "export const fork = (dice: any): (() => number) => dice.fork ? dice.fork() : ");
    assert.notEqual(asking, source, "`fork` is not written as it was: tell this test how");
    return { ...got, source: asking };
  },
});
const { HERB_GROWERS } = await import("../src/herbs.ts"), { Pen, fork, random } = await import("../src/herbPen.ts");
hooks.deregister();

type Roll = () => number;
type Grow = (pen: InstanceType<typeof Pen>, rnd: Roll, tier: number) => void;

const names = new Map<number, string>();
/** Where a throw is made: the whole way in the source from the throw out to the grower, as one number; `names` has it in words. */
function place(from: () => void): number {
  const got = {} as { stack: NodeJS.CallSite[] }; Error.captureStackTrace(got, from);
  let id = 7;
  for (const c of got.stack) { if (c.getFunctionName() === "thrown") break; id = (Math.imul(id, 31) + c.getPosition()) | 0; }
  if (!names.has(id)) names.set(id, got.stack.filter((c) => /\/src\/herbs/.test(c.getFileName() ?? "")).slice(0, 2).map((c) => `${c.getFileName()!.split("/src/")[1]}:${c.getLineNumber()}:${c.getColumnNumber()}`).join(" from "));
  return id;
}

/**
 * One shape's throws: for each stream of dice, where its throws are made, in order. A stream is known by the throw of its parent it was
 * made with. Only as many are looked up as the plainer shapes in `others` have made on the same stream: no more are compared, and that is the slow part.
 */
function thrown(grow: Grow, seed: number, tier: number, others: Map<string, number[]>[]): Map<string, number[]> {
  const log = new Map<string, number[]>();
  const watched = (dice: Roll, name: string): Roll => {
    const list: number[] = [], most = others.length ? Math.max(...others.map((o) => o.get(name)?.length ?? 0)) : Infinity; let made = 0; log.set(name, list);
    const roll = Object.assign(() => { if (made++ < most) list.push(place(roll)); return dice(); }, { fork: () => { if (made++ < most) list.push(place(roll.fork)); return watched(fork(dice), `${name}/${made}`); } });
    return roll;
  };
  const { stackTraceLimit, prepareStackTrace } = Error;
  Error.stackTraceLimit = 7; Error.prepareStackTrace = (_, calls) => calls;
  try { grow(new Pen(), watched(random(seed), ""), tier); } finally { Object.assign(Error, { stackTraceLimit, prepareStackTrace }); }
  return log;
}

/** The first throw that two shapes of one plant do not share, up to where one of them stops; none if they are in step. */
function apart(grow: Grow, seed: number): string | null {
  const far = thrown(grow, seed, 2, []), middle = thrown(grow, seed, 1, []), shapes = [thrown(grow, seed, 0, [middle, far]), middle, far];
  for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) for (const [name, plain] of shapes[b]) {
    const near = shapes[a].get(name), say = `${["near", "middle", "far"][b]} shape, stream "${name}"`;
    if (!near) { if (plain.length) return `${say}: the ${["near", "middle"][a]} one has no such stream (${names.get(plain[0])})`; continue; }
    const i = plain.findIndex((p, k) => k < near.length && p !== near[k]);
    if (i >= 0) return `${say}, throw ${i + 1}: ${names.get(plain[i])}, where the ${["near", "middle"][a]} one throws ${names.get(near[i])}`;
  }
  return null;
}

test("the near, the middle and the far shape of every kind throw the same dice", (t) => {
  const wrong: string[] = [];
  for (const [habit, grow] of Object.entries(HERB_GROWERS)) {
    // (The four shapes of a kind that are drawn, as `growHerb` grows them.)
    const got = [1, 2, 3, 4].map((v) => apart(grow as Grow, v * 131 + habit.length * 977 + habit.charCodeAt(0))).find(Boolean);
    if (got && !KNOWN.has(habit)) wrong.push(`${habit}, ${got}`);
    if (!got && KNOWN.has(habit)) t.diagnostic(`${habit} is in step now: take it out of KNOWN`);
  }
  assert.deepEqual(wrong, []);
});

test("a throw that only one shape makes is found, wherever it is", () => {
  const leaves = (sloppy: number): Grow => (_, dice, tier) => {
    for (let i = 0; i < 5; i++) {
      const rnd = fork(dice), long = rnd();
      if (sloppy === 1 && tier === 0) rnd();
      if (sloppy === 2 && tier === 2) fork(dice);
      if (tier === 2 && i % 2) continue;
      if (long > 2 || rnd() > 2) throw new Error("dice go from 0 to 1");
    }
  };
  assert.equal(apart(leaves(0), 3), null);
  assert.match(apart(leaves(1), 3)!, /^middle shape, stream "\/1", throw 2/);
  assert.match(apart(leaves(2), 3)!, /^far shape, stream "", throw 2/);
});
