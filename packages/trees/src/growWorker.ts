// A worker of the trees' (workers.ts): it does the jobs it is dealt (work.ts), one after another from its own list,
// and hands back what they made, its buffers transferred, not copied. Between two jobs it answers the other
// workers: one whose list has run out (or that came up after the jobs were dealt) is given half of this one's, the
// half it would come to last. So the workers keep at it, and even each other out,
// without the page: it may be busy for seconds.

import { readBackOnce } from "./decode.ts";
import { type Job, buffersOf, runJob } from "./work.ts";
import type { Dealt, FromWorker, ToWorker } from "./workers.ts";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
};

/** Another worker: asking for a job, giving one (or none), or saying it has jobs to give (`has`). */
type FromPeer = { ask: true } | { give: Dealt[] } | { has: true };

/** This worker's list: those that go first ahead (in the order they came), the rest after, the costliest first. */
const list: Dealt[] = [];
const peers: MessagePort[] = [];
/** The workers asked for a job and not yet answered. */
const asking = new Set<MessagePort>();
/** The workers that had none to give since this one last had jobs come: not asked again until then. */
const refused = new Set<MessagePort>();
let working = false;
/** Jobs that go first begun and not yet done, and what waits for them all to be. */
let firstOut = 0;
let firstsDone: (() => void) | null = null;
/** Which worker this is, told with each answer (`FromWorker.by`). */
const by = Math.floor(Math.random() * 1e9);

/** The page's turn's worth for a worker: other workers' asking answered (a message, not a timer, so not clamped). */
const turn = new MessageChannel();
let turned: (() => void) | null = null;
turn.port1.onmessage = () => {
  const t = turned;
  turned = null;
  t?.();
};
const between = () =>
  new Promise<void>((done) => {
    turned = done;
    turn.port2.postMessage(0);
  });

function add(d: Dealt): void {
  if (d.first) {
    const at = list.findIndex((x) => !x.first);
    list.splice(at < 0 ? list.length : at, 0, d);
  } else list.push(d);
}

/**
 * Ask the other workers for a job of theirs: those not being asked already, nor that had none since jobs last came
 * to this one. (One that never answers, never having loaded, holds up nothing: the others are asked without it.)
 */
function ask(): void {
  for (const p of peers) {
    if (asking.has(p) || refused.has(p)) continue;
    asking.add(p);
    p.postMessage({ ask: true } satisfies FromPeer);
  }
}

/**
 * Jobs came (from the page, or another worker): every worker may be asked again once they run out; and, with more
 * than one to do, the others are told so (one that came up and asked before the page had dealt any asks again).
 */
function came(): void {
  refused.clear();
  if (list.length >= 2) for (const p of peers) p.postMessage({ has: true } satisfies FromPeer);
  void work();
}

function fromPeer(port: MessagePort, e: MessageEvent<FromPeer>): void {
  const d = e.data;
  if ("ask" in d) {
    // (Half of what this one has, the half it would come to last: the cheapest, or the last to go first; never
    // the one it begins next. Their buffers handed over, not copied.)
    const give = list.length >= 2 ? list.splice(list.length - Math.floor(list.length / 2)) : [];
    port.postMessage({ give } satisfies FromPeer, buffersOf(give.map((g) => g.job)));
    return;
  }
  if ("has" in d) {
    refused.delete(port);
    if (list.length === 0 && !working) ask();
    return;
  }
  asking.delete(port);
  if (d.give.length > 0) {
    for (const g of d.give) add(g);
    came();
  } else {
    refused.add(port);
    // (Asked while it still had its last to do: those that had none are not asked again, others may be.)
    if (list.length === 0 && !working) ask();
  }
}

/** Do a job and answer the page with what it made, whenever that is. */
async function answer({ id, job }: Dealt): Promise<void> {
  const t0 = performance.now();
  let message: FromWorker;
  let transfer: Transferable[] = [];
  try {
    const value = await runJob(job as Job);
    message = { id, ok: true, value, at: performance.timeOrigin + performance.now(), ms: performance.now() - t0, by };
    transfer = buffersOf(value);
  } catch (err) {
    message = { id, ok: false, error: err instanceof Error ? (err.stack ?? err.message) : String(err), at: performance.timeOrigin + performance.now(), ms: performance.now() - t0, by };
  }
  scope.postMessage(message, transfer);
}

/**
 * Its list done, a job at a time. A job's own work is done as it is begun (the growing: plain arithmetic); one
 * that then waits on what comes from outside (a picture fetched and read, the store) is left to come, and the next
 * begun meanwhile.
 */
async function work(): Promise<void> {
  if (working) return;
  working = true;
  while (list.length > 0) {
    const next = list.shift()!;
    // (Those that go first done first, whole: one that waits on what comes from outside (a picture fetched) is
    // not left to be got on with only between the others.)
    if (!next.first && firstOut > 0) {
      list.unshift(next);
      await new Promise<void>((done) => (firstsDone = done));
      continue;
    }
    // (About to do its last: another's, asked for now, may be here by the time it is done.)
    if (list.length === 0) ask();
    if (next.first) {
      firstOut++;
      void answer(next).finally(() => {
        if (--firstOut > 0) return;
        const done = firstsDone;
        firstsDone = null;
        done?.();
      });
    } else void answer(next);
    // (Others' asking, and jobs the page deals meanwhile (some to go first), heard before the next.)
    await between();
  }
  working = false;
  ask();
}

scope.onmessage = (e) => {
  const d = e.data;
  if ("peer" in d) {
    const port = d.peer;
    port.onmessage = (m: MessageEvent<FromPeer>) => fromPeer(port, m);
    peers.push(port);
    // (Made, or up, after the jobs were dealt to those up before it: it takes its share from them.)
    if (list.length === 0 && !working) ask();
    return;
  }
  // (A look in the store is begun at once, beside whatever this one is doing: the page waits on it to deal more.)
  for (const j of d.jobs) if (j.now) void answer(j);
  else add(j);
  if (list.length > 0) came();
};
// (Its modules are in, and its pictures' reading back set up (decode.ts `readBackOnce`): the page may count on it.
// Set up now, as it starts, while the page is free: the first read back waits for the page's thread.)
void readBackOnce().finally(() => scope.postMessage({ ready: true }));
