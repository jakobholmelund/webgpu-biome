// A worker of the trees' (workers.ts): it does the jobs it is dealt (work.ts), one after another from its own list,
// and hands back what they made, its buffers transferred, not copied. Between two jobs it answers the other
// workers: one whose list has run out (or that came up after the jobs were dealt) is given half of this one's, the
// half it would come to last. So the workers keep at it, and even each other out,
// without the page: it may be busy for seconds.
//
// A job made of others' pieces (`gather`, the palms' atlas from its bands) is held here until they have all come,
// from this worker or the others that did them, worker to worker, then done ahead of the rest.

import { readBackOnce } from "./decode.ts";
import { type Job, buffersOf, keptAllMade, runJob } from "./work.ts";
import type { Dealt, FromWorker, ToWorker } from "./workers.ts";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  close(): void;
};

/**
 * Another worker: asking for a job, giving one (or none), saying it has jobs to give (`has`), or that it is closing
 * and neither asks nor gives any more (`gone`), or handing over a
 * piece it made of a job gathering here (`piece`: its key), or that it failed.
 */
type FromPeer = { ask: true } | { give: Dealt[] } | { has: true } | { gone: true } | { piece: number; ok: true; value: unknown } | { piece: number; ok: false; error: string };

/** This worker's list: those that go first ahead (in the order they came), the rest after, the costliest first. */
const list: Dealt[] = [];
const peers: MessagePort[] = [];
/** The other workers by which they are (`Dealt.piece.to`), and which this one is. */
const peerById = new Map<number, MessagePort>();
let me = -1;
/** Jobs gathering here, by key, with the pieces come for them (some may come before the job). */
const gathering = new Map<number, { dealt?: Dealt; pieces: unknown[]; error?: string }>();
/** The workers asked for a job and not yet answered. */
const asking = new Set<MessagePort>();
/** The workers that had none to give since this one last had jobs come: not asked again until then. */
const refused = new Set<MessagePort>();
let working = false;
/** Told to close: it takes no more jobs, and hands back what it is still given (`fromPeer`). */
let closing = false;
/** What waits, closing, for the workers it had asked to have answered. */
let answered: (() => void) | null = null;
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
  if (closing) return;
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
  if ("gone" in d) {
    // (It will not answer, if asked; nor is it asked again.)
    const at = peers.indexOf(port);
    if (at >= 0) peers.splice(at, 1);
    asking.delete(port);
    refused.delete(port);
    if (asking.size === 0) answered?.();
    return;
  }
  if ("ask" in d) {
    // (Closing: it has told the one asking so (`gone`), which waits for no answer.)
    if (closing) return;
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
  if ("piece" in d) {
    pieceCame(d.piece, d.ok ? { value: d.value } : { error: d.error });
    return;
  }
  asking.delete(port);
  if (closing) {
    // (Asked for before it was told to close: handed back to the one it came from, which has work yet. Kept, the
    // jobs would go with this worker, and the page wait for them for ever.)
    if (d.give.length > 0) port.postMessage({ give: d.give } satisfies FromPeer, buffersOf(d.give.map((g) => g.job)));
    if (asking.size === 0) answered?.();
    return;
  }
  if (d.give.length > 0) {
    for (const g of d.give) add(g);
    came();
  } else {
    refused.add(port);
    // (Asked while it still had its last to do: those that had none are not asked again, others may be.)
    if (list.length === 0 && !working) ask();
  }
}

/** A piece of a job gathering here come (or failed): the job, once all have come and it has been dealt, begun. */
function pieceCame(key: number, piece: { value: unknown } | { error: string }): void {
  let g = gathering.get(key);
  if (!g) gathering.set(key, (g = { pieces: [] }));
  if ("error" in piece) g.error ??= piece.error;
  else g.pieces.push(piece.value);
  gathered(key);
}

/** A job gathering here, if it has been dealt and all its pieces have come: added ahead of those waiting, or failed. */
function gathered(key: number): void {
  const g = gathering.get(key);
  const d = g?.dealt;
  if (!g || !d?.gather) return;
  if (g.error !== undefined) {
    gathering.delete(key);
    scope.postMessage({ id: d.id, ok: false, error: g.error, at: performance.timeOrigin + performance.now(), ms: 0, by });
    return;
  }
  if (g.pieces.length < d.gather.count) return;
  gathering.delete(key);
  (d.job as { pieces?: unknown[] }).pieces = g.pieces;
  add({ id: d.id, job: d.job, first: true });
  came();
}

/** What a piece made, handed to the worker gathering it (this one, or another). */
function handOn(to: number, message: FromPeer, transfer: Transferable[]): boolean {
  if (to === me) {
    if ("piece" in message) pieceCame(message.piece, message.ok ? { value: message.value } : { error: message.error });
    return true;
  }
  const port = peerById.get(to);
  if (!port) return false;
  port.postMessage(message, transfer);
  return true;
}

/**
 * Do a job and answer the page with what it made, whenever that is; a piece's, the worker gathering it (the page
 * told only that it is done).
 */
async function answer({ id, job, piece }: Dealt): Promise<void> {
  const t0 = performance.now();
  let message: FromWorker;
  let transfer: Transferable[] = [];
  try {
    let value = await runJob(job as Job);
    if (piece) {
      if (!handOn(piece.to, { piece: piece.key, ok: true, value }, buffersOf(value))) throw new Error("webgpu-trees: the worker gathering a piece is gone");
      value = null;
    }
    message = { id, ok: true, value, at: performance.timeOrigin + performance.now(), ms: performance.now() - t0, by };
    transfer = buffersOf(value);
  } catch (err) {
    const error = err instanceof Error ? (err.stack ?? err.message) : String(err);
    if (piece) handOn(piece.to, { piece: piece.key, ok: false, error }, []);
    message = { id, ok: false, error, at: performance.timeOrigin + performance.now(), ms: performance.now() - t0, by };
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
  if ("close" in d) {
    // (The page has nothing more for it: closed once what it was keeping in the store is kept, so nothing it grew,
    // nor its garbage, is held a moment longer.)
    // (One that came up only now had asked the others for jobs before it heard this: it closes once they have
    // answered, and what they gave is back with them.)
    closing = true;
    for (const p of peers) p.postMessage({ gone: true } satisfies FromPeer);
    const back = asking.size === 0 ? Promise.resolve() : new Promise<void>((done) => (answered = done));
    void back.then(keptAllMade).finally(() => scope.close());
    return;
  }
  if ("you" in d) {
    me = d.you;
    return;
  }
  if ("peer" in d) {
    const port = d.peer;
    peerById.set(d.id, port);
    port.onmessage = (m: MessageEvent<FromPeer>) => fromPeer(port, m);
    peers.push(port);
    // (Made, or up, after the jobs were dealt to those up before it: it takes its share from them.)
    if (list.length === 0 && !working) ask();
    return;
  }
  // (A look in the store is begun at once, beside whatever this one is doing: the page waits on it to deal more.)
  for (const j of d.jobs)
    if (j.now) void answer(j);
    else if (j.gather) {
      // (Held until its pieces have come: meanwhile this one grows.)
      const g = gathering.get(j.gather.key);
      if (g) g.dealt = j;
      else gathering.set(j.gather.key, { dealt: j, pieces: [] });
      gathered(j.gather.key);
    } else add(j);
  if (list.length > 0) came();
};
// (Its modules are in, and its pictures' reading back set up (decode.ts `readBackOnce`): the page may count on it.
// Set up now, as it starts, while the page is free: the first read back waits for the page's thread.)
void readBackOnce().finally(() => scope.postMessage({ ready: true }));
