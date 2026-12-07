// The trees' workers: a few module workers (growWorker.ts) the page hands its growing and its palms' pictures to
// (work.ts), so it keeps drawing while they work, and they work side by side. Made when first wanted, let go as
// soon as the last job they were dealt is answered (in the page's next task; each closes itself once what it was
// keeping in the store is kept): what a worker grew it no longer holds, nor its garbage, while the page puts the trees
// together. A later job makes them again. Where a worker cannot be had (no Worker, a bundler that left its module
// behind, a page that forbids it), the jobs come back refused (`WorkerGone`) and the page does them itself.
//
// The jobs asked for in one turn of the page are dealt out together, in the microtask after it, once the workers
// are up (their modules in), each its share (the costliest first, each to the worker with least to do), and each
// keeps its own list. A worker whose list runs out, or that comes up later, takes the last of another's, worker to
// worker (growWorker.ts): no worker waits for the page to hand it its next job, so they keep growing while the
// page's thread is held (a host building its scene). The page only hears what each made, when it next has its turn.
//
// Chrome lets a worker start, and hands it what the page posts it, only while the page has turns: a worker made
// just before the page is held starts after the hold, and what is posted to one that has not quite started (or in
// the very task the page heard it was up) waits for the page's next turn. So the workers are made ahead of their
// jobs (`makeWorkersAhead`), and their jobs dealt once all are up, in a later task (`deal`).
//
// A job may be made of others' (`gather`: the palms' atlas from its bands): it is dealt to a worker of its own, and
// each of its pieces (`piece`), whichever worker does it, is handed to that worker, not to the page; the page hears
// only that each is done. So the whole is made while the page is held too.

import { type Job } from "./work.ts";

/** A job no worker could take: do it on the page. */
export class WorkerGone extends Error {}

interface Waiting {
  job: Job;
  first?: boolean;
  now?: boolean;
  /** Told once the job has been posted to a worker. */
  posted?: () => void;
  /** Made of so many pieces (`piece`, of the same key), handed to it by the workers that do them. */
  gather?: { key: number; count: number };
  /** A piece of the job gathering by this key: what it makes goes to that job's worker; the page is told `null`. */
  piece?: number;
  /** How long it is likely to take, in any unit (the same for every job): how the jobs are dealt. */
  cost: number;
  /** How many workers its asker would have at work, at most: the pool is no larger than its askers at work want. */
  most: number;
  transfer?: Transferable[];
  resolve(value: unknown): void;
  reject(err: unknown): void;
}

interface Slot {
  /** Which worker it is, to the others (`Dealt.piece.to`). */
  id: number;
  worker: Worker;
  ready: boolean;
  /** The cost of the jobs dealt to it and not yet answered by it (less, where it took others' too). */
  load: number;
  /** The timer that takes it for one that never loads. */
  loading: ReturnType<typeof setTimeout>;
  /** Whether it has been dealt a job: then let go as soon as none is waiting or at work (else after `IDLE_MS`). */
  worked: boolean;
}

/**
 * A job as a worker is handed it (growWorker.ts): which it is, and whether it goes ahead of those waiting
 * (`first`), or is begun as it comes, never waiting on another (`now`: a look in the store).
 */
export interface Dealt {
  id: number;
  job: Job;
  first?: true;
  now?: true;
  /** Held until its pieces have come (from this worker or others), then done ahead of those waiting. */
  gather?: { key: number; count: number };
  /** What it makes handed to the worker `to`, for the job gathering by `key`. */
  piece?: { key: number; to: number };
}

/** What the page tells a worker: jobs to add to its list, or another worker to take jobs from (and give them to). */
export type ToWorker = { jobs: Dealt[] } | { peer: MessagePort; id: number } | { you: number } | { close: true };

/**
 * What a worker tells the page: that its modules are in, or what a job made; `at`: when (its clock, from the time
 * origin), `ms`: how long it took, `by`: which worker did it (for a bench to tell them apart).
 */
export type FromWorker = { ready: true } | { id: number; ok: true; value: unknown; at: number; ms: number; by: number } | { id: number; ok: false; error: string; at: number; ms: number; by: number };

/** How long workers made ahead (`makeWorkersAhead`) wait for a job before they are let go (ms). */
const IDLE_MS = 3000;
/** How long a worker told to close may take to keep what it was keeping before it is ended all the same (ms). */
const CLOSE_MS = 60000;
/** How long a worker may take to load its modules before it is taken for one that never will (ms). */
const LOAD_MS = 30000;
/**
 * How long, after the first worker is up, the jobs wait for the others before they are dealt to those up (ms): the
 * others then take their shares from them once they are up, if the page lets them (see `deal`).
 */
const UP_GRACE_MS = 1000;

let slots: Slot[] = [];
/** Asked for this turn, dealt in the microtask after it. */
const queue: Waiting[] = [];
/** Dealt and not yet answered, by id: whichever worker answers (it may have taken the job from another). */
const doing = new Map<number, Waiting & { slot: Slot }>();
let broken = false;
let nextId = 1;
let nextSlot = 1;
let nextGather = 1;
/** The worker each gathering job was dealt to, by its key, until it is answered. */
const gatherAt = new Map<number, number>();
/** Workers told to close and not yet ended for sure: ended at once if the workers are let go (`letWorkersGo`). */
const closing = new Set<Worker>();
let dealing = false;
let idle: ReturnType<typeof setTimeout> | null = null;
/** When the first worker came up, waiting for the rest (`deal`), and the timer that deals without them. */
let firstUp = NaN;
let grace: ReturnType<typeof setTimeout> | null = null;
/** How many workers to grow with by default: the cores less two (the page's, and the graphics'), one to six. */
export function defaultWorkers(): number {
  const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(6, cores - 2));
}

/** Whether there are workers to be had on this page (none once one failed to load). */
export function canUseWorkers(): boolean {
  return !broken && typeof Worker !== "undefined";
}

/** Every job waiting or being done refused (`WorkerGone`), to be done on the page; the workers let go. */
function refuseAll(why: string): void {
  if (idle !== null) {
    clearTimeout(idle);
    idle = null;
  }
  if (grace !== null) {
    clearTimeout(grace);
    grace = null;
  }
  firstUp = NaN;
  gatherAt.clear();
  const refused = [...queue.splice(0), ...doing.values()];
  doing.clear();
  for (const s of slots) s.worker.terminate();
  slots = [];
  for (const w of closing) w.terminate();
  closing.clear();
  for (const w of refused) w.reject(new WorkerGone(why));
}

/** Give up on workers for this page: every job waiting or being done is refused, to be done on the page. */
function breakDown(): void {
  broken = true;
  refuseAll("webgpu-trees: no worker could be had");
}

function spawn(): Slot | null {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./growWorker.ts", import.meta.url), { type: "module", name: "webgpu-trees" });
  } catch {
    breakDown();
    return null;
  }
  const slot: Slot = { id: nextSlot++, worker, ready: false, load: 0, loading: 0 as unknown as ReturnType<typeof setTimeout>, worked: false };
  slot.loading = setTimeout(() => {
    if (!slot.ready && slots.includes(slot)) breakDown();
  }, LOAD_MS);
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const d = e.data;
    if (!slot.ready) {
      slot.ready = true;
      clearTimeout(slot.loading);
      // (Jobs kept for want of the workers up are dealt now: in a later task, not this one, see `deal`.)
      if (queue.length > 0) setTimeout(soon, 0);
    }
    if ("ready" in d) return;
    const w = doing.get(d.id);
    if (!w) return;
    doing.delete(d.id);
    if (w.gather) gatherAt.delete(w.gather.key);
    // (Off the share of the worker it was dealt to, whichever did it.)
    w.slot.load -= w.cost;
    if (d.ok) w.resolve(d.value);
    else w.reject(new Error(d.error));
    idleCheck();
  };
  worker.onerror = (e) => {
    e.preventDefault();
    // (A job that threw is answered as such; an error here is the worker's own: its modules did not load.)
    breakDown();
  };
  worker.onmessageerror = () => breakDown();
  // (Each worker can take jobs from every other, and they from it, and hand each other pieces: a channel between it
  // and each made before, each told which the other is.)
  worker.postMessage({ you: slot.id } satisfies ToWorker);
  for (const other of slots) {
    const ch = new MessageChannel();
    other.worker.postMessage({ peer: ch.port1, id: slot.id } satisfies ToWorker, [ch.port1]);
    worker.postMessage({ peer: ch.port2, id: other.id } satisfies ToWorker, [ch.port2]);
  }
  slots.push(slot);
  return slot;
}

/**
 * As many workers as the askers waiting or at work want, at most (`Waiting.most`), or `atLeast`: the largest of
 * them. Only ever lowered while none is at work (nothing dealt and unanswered), so no worker let go holds a job,
 * its own or one it took from another; those made last are let go.
 */
function mostWanted(atLeast = 0): number {
  let m = atLeast;
  for (const w of queue) m = Math.max(m, w.most);
  for (const w of doing.values()) m = Math.max(m, w.most);
  if (doing.size === 0 && m > 0) for (const s of slots.splice(m)) closeSlot(s);
  return m;
}

/**
 * Let the workers go once none has anything to do: in the page's next task once they have done jobs (a job asked for
 * in this one, or in the microtasks after it, as a set's growing is asked for once its looks in the store are
 * answered, keeps them), or a while after they were made ahead with none yet.
 */
function idleCheck(): void {
  if (idle !== null) {
    clearTimeout(idle);
    idle = null;
  }
  if (slots.length > 0 && queue.length === 0 && doing.size === 0) idle = setTimeout(closeIdle, slots.some((s) => s.worked) ? 0 : IDLE_MS);
}

/**
 * The workers let go, none having anything to do: each told to close, which it does once what it was keeping in
 * the store is kept (growWorker.ts), so nothing kept is cut short; ended all the same if it has not after
 * `CLOSE_MS`. Gone from the pool at once: a job asked for after makes new ones.
 */
function closeIdle(): void {
  idle = null;
  if (queue.length > 0 || doing.size > 0) return;
  if (grace !== null) {
    clearTimeout(grace);
    grace = null;
  }
  firstUp = NaN;
  for (const s of slots.splice(0)) closeSlot(s);
}

/** A worker with nothing to do told to close (see `closeIdle`), out of the pool. */
function closeSlot(s: Slot): void {
  clearTimeout(s.loading);
  const w = s.worker;
  w.onmessage = null;
  w.onerror = (e) => e.preventDefault();
  w.onmessageerror = null;
  w.postMessage({ close: true } satisfies ToWorker);
  closing.add(w);
  const end = setTimeout(() => {
    closing.delete(w);
    w.terminate();
  }, CLOSE_MS);
  // (In node, as the tests run it, the timer does not keep the process alive.)
  (end as unknown as { unref?: () => void }).unref?.();
}

/** Deal in the microtask after this one (the jobs asked for in the same turn together). */
function soon(): void {
  if (dealing) return;
  dealing = true;
  queueMicrotask(deal);
}

/**
 * Deal out the jobs asked for this turn: as many workers made as there are jobs being done, up to the most their
 * askers want (`mostWanted`); the
 * jobs that go first dealt first, then the rest from the costliest down, each to the worker with least to do then
 * (so the costly ones are spread, and each worker's list ends with its cheapest: those another may take).
 *
 * Only once every worker made is up (its modules in, `ready`), and never in the task that heard the last one say
 * so: what the page posts a worker before it has quite started (Chrome: before the page has had a turn after it
 * said it was up) waits on the page, and the page may then be held for seconds. One up later than the others by
 * `UP_GRACE_MS` is not waited for: it takes its share from them once it is up (growWorker.ts), if the page has had
 * a turn to put them in touch.
 */
function deal(): void {
  dealing = false;
  if (queue.length === 0 || broken) return idleCheck();
  const want = Math.min(mostWanted(), doing.size + queue.length);
  while (slots.length < want && !broken) spawn();
  const up = slots.filter((s) => s.ready);
  if (broken || up.length === 0) return;
  if (up.length < slots.length) {
    if (Number.isNaN(firstUp)) firstUp = performance.now();
    const left = firstUp + UP_GRACE_MS - performance.now();
    if (left > 0) {
      grace ??= setTimeout(() => {
        grace = null;
        soon();
      }, left);
      return;
    }
  }
  const jobs = queue.splice(0);
  const now = jobs.filter((w) => w.now);
  // (Those gathering first among those that go first: their pieces, dealt after them, are told where they go.)
  const ahead = jobs.filter((w) => !w.now && w.first).sort((a, b) => Number(!!b.gather) - Number(!!a.gather));
  const rest = jobs.filter((w) => !w.now && !w.first).sort((a, b) => b.cost - a.cost);
  const lists = new Map<Slot, { dealt: Dealt[]; transfer: Transferable[]; posted: (() => void)[] }>();
  for (const w of [...now, ...ahead, ...rest]) {
    const to = w.piece === undefined ? undefined : gatherAt.get(w.piece);
    if (w.piece !== undefined && to === undefined) {
      w.reject(new Error("webgpu-trees: a piece of a job no worker is gathering"));
      continue;
    }
    let slot = up[0];
    for (const s of up) if (s.load < slot.load) slot = s;
    slot.load += w.cost;
    slot.worked = true;
    const id = nextId++;
    doing.set(id, { ...w, slot });
    let list = lists.get(slot);
    if (!list) lists.set(slot, (list = { dealt: [], transfer: [], posted: [] }));
    if (w.gather) gatherAt.set(w.gather.key, slot.id);
    list.dealt.push({
      id,
      job: w.job,
      ...(w.now ? { now: true as const } : w.first ? { first: true as const } : {}),
      ...(w.gather ? { gather: w.gather } : {}),
      ...(to !== undefined ? { piece: { key: w.piece!, to } } : {}),
    });
    if (w.transfer) list.transfer.push(...w.transfer);
    if (w.posted) list.posted.push(w.posted);
  }
  for (const [slot, list] of lists) slot.worker.postMessage({ jobs: list.dealt } satisfies ToWorker, list.transfer);
  idleCheck();
  for (const list of lists.values()) for (const p of list.posted) p();
}

/**
 * Make up to `workers` workers now, ahead of the jobs that will come for them: a worker only starts once the page
 * has had a turn after it was made (Chrome: some 2 ms of the page's thread free), so one made with its jobs, just
 * before the page is held, would wait out the hold before it could begin. Let go as idle ones are, if no job comes.
 */
export function makeWorkersAhead(workers: number): void {
  const n = Math.floor(workers);
  if (!canUseWorkers() || n < 1) return;
  mostWanted(n);
  while (slots.length < n && !broken) spawn();
  if (queue.length === 0 && doing.size === 0) idleCheck();
}

/** How a job is done in a worker (`inWorker`). */
export interface InWorker {
  first?: boolean;
  now?: boolean;
  cost?: number;
  transfer?: Transferable[];
  posted?: () => void;
  gather?: { key: number; count: number };
  piece?: number;
}

/** A key for a job made of others (`InWorker.gather`), and its pieces (`InWorker.piece`): asked for in the same turn. */
export function newGather(): number {
  return nextGather++;
}

/** Let the workers go now (a later job makes them again). Jobs waiting or being done are refused. */
export function letWorkersGo(): void {
  refuseAll("webgpu-trees: the workers were let go");
}

/**
 * Do a job in a worker, with up to `workers` of them at work. Refused (`WorkerGone`) where no worker can be had.
 * `first`: ahead of the jobs waiting (they are waited on longest). `now`: begun by the worker as it comes, beside
 * whatever it is doing (a look in the store: what the jobs dealt after it wait on). `cost`: how long it is likely
 * to take, beside the others asked for in the same turn (by default 1): the costliest are dealt first, and spread.
 * `transfer`: the job's buffers, handed over. `posted`: told once it has been posted to a worker (not if refused).
 * `gather`: made of `count` pieces (`piece`, the same `key`, asked for in the same turn), handed to it worker to
 * worker; what each piece makes goes there, and the page is answered `null` for it.
 */
export function inWorker<T>(job: Job, workers: number, how: InWorker = {}): Promise<T> {
  if (!canUseWorkers()) return Promise.reject(new WorkerGone("webgpu-trees: no worker could be had"));
  return new Promise<T>((resolve, reject) => {
    queue.push({
      job,
      cost: how.cost ?? 1,
      most: Math.max(1, Math.floor(workers)),
      resolve: resolve as (v: unknown) => void,
      reject,
      ...(how.first ? { first: true } : {}),
      ...(how.now ? { now: true } : {}),
      ...(how.posted ? { posted: how.posted } : {}),
      ...(how.gather ? { gather: how.gather } : {}),
      ...(how.piece !== undefined ? { piece: how.piece } : {}),
      ...(how.transfer ? { transfer: how.transfer } : {}),
    });
    if (idle !== null) {
      clearTimeout(idle);
      idle = null;
    }
    soon();
  });
}
