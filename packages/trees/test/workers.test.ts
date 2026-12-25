// The workers' pool (workers.ts): never more workers than the askers waiting or at work want, and none kept once
// all it was dealt is answered. A pretend Worker, up a moment after it is made, answers each job it is dealt when
// told to, and closes when told to: the test counts those alive.
import assert from "node:assert/strict";
import { test } from "node:test";

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  alive = true;
  jobs: { id: number }[] = [];
  constructor() {
    FakeWorker.all.push(this);
    setTimeout(() => this.alive && this.onmessage?.({ data: { ready: true } }), 1);
  }
  closed = false;
  postMessage(m: { jobs?: { id: number }[]; close?: true }): void {
    if (m.jobs) this.jobs.push(...m.jobs);
    // (A worker told to close closes itself, once what it keeps is kept: here at once.)
    if (m.close) {
      this.closed = true;
      this.alive = false;
    }
  }
  terminate(): void {
    this.alive = false;
  }
  /** Each job it holds answered. */
  answerAll(): void {
    for (const j of this.jobs.splice(0)) this.onmessage?.({ data: { id: j.id, ok: true, value: j.id, at: 0, ms: 0, by: 0 } });
  }
}
(globalThis as { Worker?: unknown }).Worker = FakeWorker;

const { inWorker, letWorkersGo, makeWorkersAhead } = await import("../src/workers.ts");
const alive = () => FakeWorker.all.filter((w) => w.alive);
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const job = { kind: "drawnPalms", keep: false } as const;
const answerAll = () => {
  for (const w of alive()) w.answerAll();
};
/** The jobs the workers alive hold, dealt and not yet answered. */
const held = () => alive().reduce((n, w) => n + w.jobs.length, 0);
/**
 * Until `done`, or fail after `ms`. The pool deals and lets go in timers (once the workers are up, in a task after),
 * which a busy machine may hold back past any fixed wait.
 */
async function until(done: () => boolean, what: () => string, ms = 10000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) assert.fail(`${what()} after ${ms} ms`);
    await tick(5);
  }
}
/** Until `n` jobs are dealt. */
async function dealt(n: number): Promise<void> {
  await until(() => held() >= n, () => `${held()} of ${n} jobs dealt`);
  assert.equal(held(), n);
}
/** Until the pool is let go: well before the `IDLE_MS` (3 s) that workers made ahead with no job wait. */
const letGo = () => until(() => alive().length === 0, () => `${alive().length} workers kept`, 2000);

test("the pool is no larger than its askers at work want, and an earlier, larger ask does not hold it", async () => {
  // (Six workers made ahead for a set that then asks for no more than four: four keep on.)
  makeWorkersAhead(6);
  assert.equal(alive().length, 6);
  const four = Array.from({ length: 8 }, () => inWorker(job, 4));
  await dealt(8);
  assert.equal(alive().length, 4);
  answerAll();
  await Promise.all(four);
  // (All answered: the pool is let go in the page's next task, each worker told to close, not ended: the four, and
  // the two made ahead that were not wanted.)
  await letGo();
  assert.equal(FakeWorker.all.filter((w) => w.closed).length, 6);

  // (An asker wanting six, while four are at work for another: up to six, made again. Once all is answered and one
  // wanting two asks, two.)
  const more = Array.from({ length: 4 }, () => inWorker(job, 4));
  await dealt(4);
  const six = Array.from({ length: 8 }, () => inWorker(job, 6));
  await dealt(12);
  assert.equal(alive().length, 6);
  answerAll();
  await Promise.all([...more, ...six]);
  const two = Array.from({ length: 5 }, () => inWorker(job, 2));
  await dealt(5);
  assert.equal(alive().length, 2);
  answerAll();
  await Promise.all(two);
  letWorkersGo();
  assert.equal(alive().length, 0);
});

test("the pool is kept while a job is asked for in the microtasks after the last answer, as a set's growing is", async () => {
  const looks = inWorker(job, 3);
  await dealt(1);
  assert.equal(alive().length, 1);
  const first = alive()[0];
  // (The growing asked for as the looks are answered, in the microtasks after: the same workers take it.)
  const grow = looks.then(() => Promise.all(Array.from({ length: 3 }, () => inWorker(job, 3))));
  answerAll();
  await dealt(3);
  assert.equal(alive().length, 3);
  assert.ok(first.alive, "the worker that did the looks was let go before the growing came");
  answerAll();
  await grow;
  await letGo();
});

test("workers made ahead with no job yet are kept a while for the jobs to come", async () => {
  makeWorkersAhead(2);
  await tick(100);
  assert.equal(alive().length, 2);
  const two = Array.from({ length: 2 }, () => inWorker(job, 2));
  await dealt(2);
  answerAll();
  await Promise.all(two);
  await letGo();
});

/**
 * growWorker.ts as a worker runs it, `n` of them in this thread, each with a scope of its own: what each tells the
 * page, and whether it has closed (closed, it hears and says nothing more, as a real one).
 */
async function realWorkers(n: number, tag: string) {
  const g = globalThis as unknown as { self?: unknown; MessageChannel: typeof MessageChannel };
  const before = g.self;
  const Channel = g.MessageChannel;
  const made = [];
  for (let k = 0; k < n; k++) {
    const scope = {
      onmessage: null as ((e: { data: unknown }) => void) | null,
      answered: [] as number[],
      closed: false,
      ports: [] as MessagePort[],
      postMessage(m: { id?: number }): void {
        if (!scope.closed && m.id !== undefined) scope.answered.push(m.id);
      },
      close(): void {
        scope.closed = true;
        for (const p of scope.ports) p.close();
      },
      tell(m: { peer?: MessagePort }): void {
        if (m.peer) scope.ports.push(m.peer);
        scope.onmessage!({ data: m });
      },
    };
    g.self = scope;
    // (The channel it keeps for its own turns closed with it: open, it would keep the tests from ending.)
    g.MessageChannel = class extends Channel {
      constructor() {
        super();
        scope.ports.push(this.port1);
      }
    };
    await import(`../src/growWorker.ts?${tag}${k}`);
    made.push(scope);
  }
  g.self = before;
  g.MessageChannel = Channel;
  return made;
}

test("a worker told to close as it comes up hands back the jobs it had asked another for", async (t) => {
  // (It hears of the other, and asks it for half its jobs, just before it hears it is to close: `mostWanted` lets go
  // of workers made ahead that are not up yet. Kept, those jobs went with it, and the trees never came. The other
  // is played here, so what comes when is certain.)
  const [goes] = await realWorkers(1, "back");
  const { port1: other, port2 } = new MessageChannel();
  const heard: { ask?: true; gone?: true; give?: { id: number }[] }[] = [];
  other.onmessage = (e) => heard.push(e.data);
  t.after(() => (goes.close(), other.close()));
  goes.tell({ peer: port2, id: 1 } as never);
  goes.tell({ close: true } as never);
  await until(() => heard.length >= 2, () => `heard ${JSON.stringify(heard)}`, 5000);
  assert.deepEqual(heard, [{ ask: true }, { gone: true }]);
  assert.equal(goes.closed, false, "closed with an answer still to come");
  const give = [3, 4, 5].map((id) => ({ id, job: { kind: "starRows", j0: id, j1: id + 1, keep: false } }));
  other.postMessage({ give });
  await until(() => goes.closed, () => "not closed", 5000);
  await until(() => heard.length >= 3, () => "the jobs were not handed back", 5000);
  assert.deepEqual(heard[2].give, give);
  assert.deepEqual(goes.answered, []);
});

test("workers told to close while each waits for the other's answer both close", async (t) => {
  const [a, b] = await realWorkers(2, "both");
  t.after(() => (a.close(), b.close()));
  const ch = new MessageChannel();
  a.tell({ peer: ch.port1, id: 2 } as never);
  b.tell({ peer: ch.port2, id: 1 } as never);
  a.tell({ close: true } as never);
  b.tell({ close: true } as never);
  await until(() => a.closed && b.closed, () => `closed: ${a.closed}, ${b.closed}`, 5000);
});
