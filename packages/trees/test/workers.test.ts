// The workers' pool (workers.ts): never more workers than the askers waiting or at work want. A pretend Worker,
// up a moment after it is made, answers each job it is dealt when told to: the test counts those alive.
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
  postMessage(m: { jobs?: { id: number }[] }): void {
    if (m.jobs) this.jobs.push(...m.jobs);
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

test("the pool is no larger than its askers at work want, and an earlier, larger ask does not hold it", async () => {
  // (Six workers made ahead for a set that then asks for no more than four: four keep on.)
  makeWorkersAhead(6);
  assert.equal(alive().length, 6);
  const four = Array.from({ length: 8 }, () => inWorker(job, 4));
  await tick();
  assert.equal(alive().length, 4);
  assert.equal(alive().reduce((n, w) => n + w.jobs.length, 0), 8);
  answerAll();
  await Promise.all(four);

  // (An asker wanting six, while four are at work for another: up to six. Once all is answered and one wanting
  // two asks, two.)
  const more = Array.from({ length: 4 }, () => inWorker(job, 4));
  await tick();
  const six = Array.from({ length: 8 }, () => inWorker(job, 6));
  await tick();
  assert.equal(alive().length, 6);
  answerAll();
  await Promise.all([...more, ...six]);
  const two = Array.from({ length: 5 }, () => inWorker(job, 2));
  await tick();
  assert.equal(alive().length, 2);
  answerAll();
  await Promise.all(two);
  letWorkersGo();
  assert.equal(alive().length, 0);
});
