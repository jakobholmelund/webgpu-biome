// The trees' workers: a few module workers (growWorker.ts) the page hands its growing and its palms' pictures to
// (work.ts), so it keeps drawing while they work, and they work side by side. Made when first wanted, let go a
// little after the last job is done. Where a worker cannot be had (no Worker, a bundler that left its module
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

import { type Job } from "./work.ts";

/** A job no worker could take: do it on the page. */
export class WorkerGone extends Error {}

interface Waiting {
  job: Job;
  first?: boolean;
  now?: boolean;
  /** Told once the job has been posted to a worker. */
  posted?: () => void;
  /** How long it is likely to take, in any unit (the same for every job): how the jobs are dealt. */
  cost: number;
  /** How many workers its asker would have at work, at most: the pool is no larger than its askers at work want. */
  most: number;
  transfer?: Transferable[];
  resolve(value: unknown): void;
  reject(err: unknown): void;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  /** The cost of the jobs dealt to it and not yet answered by it (less, where it took others' too). */
  load: number;
  /** The timer that takes it for one that never loads. */
  loading: ReturnType<typeof setTimeout>;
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
}

/** What the page tells a worker: jobs to add to its list, or another worker to take jobs from (and give them to). */
export type ToWorker = { jobs: Dealt[] } | { peer: MessagePort };

/**
 * What a worker tells the page: that its modules are in, or what a job made; `at`: when (its clock, from the time
 * origin), `ms`: how long it took, `by`: which worker did it (for a bench to tell them apart).
 */
export type FromWorker = { ready: true } | { id: number; ok: true; value: unknown; at: number; ms: number; by: number } | { id: number; ok: false; error: string; at: number; ms: number; by: number };

/** How long after its last job the workers are let go (ms). */
const IDLE_MS = 3000;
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
  const refused = [...queue.splice(0), ...doing.values()];
  doing.clear();
  for (const s of slots) s.worker.terminate();
  slots = [];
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
  const slot: Slot = { worker, ready: false, load: 0, loading: 0 as unknown as ReturnType<typeof setTimeout> };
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
  // (Each worker can take jobs from every other, and they from it: a channel between it and each made before.)
  for (const other of slots) {
    const ch = new MessageChannel();
    other.worker.postMessage({ peer: ch.port1 } satisfies ToWorker, [ch.port1]);
    worker.postMessage({ peer: ch.port2 } satisfies ToWorker, [ch.port2]);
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
  if (doing.size === 0 && m > 0)
    for (const s of slots.splice(m)) {
      clearTimeout(s.loading);
      s.worker.terminate();
    }
  return m;
}

/** Let the workers go a while after none has anything to do. */
function idleCheck(): void {
  if (idle !== null) {
    clearTimeout(idle);
    idle = null;
  }
  if (slots.length > 0 && queue.length === 0 && doing.size === 0) idle = setTimeout(letWorkersGo, IDLE_MS);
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
  const ahead = jobs.filter((w) => !w.now && w.first);
  const rest = jobs.filter((w) => !w.now && !w.first).sort((a, b) => b.cost - a.cost);
  const lists = new Map<Slot, { dealt: Dealt[]; transfer: Transferable[]; posted: (() => void)[] }>();
  for (const w of [...now, ...ahead, ...rest]) {
    let slot = up[0];
    for (const s of up) if (s.load < slot.load) slot = s;
    slot.load += w.cost;
    const id = nextId++;
    doing.set(id, { ...w, slot });
    let list = lists.get(slot);
    if (!list) lists.set(slot, (list = { dealt: [], transfer: [], posted: [] }));
    list.dealt.push({ id, job: w.job, ...(w.now ? { now: true as const } : w.first ? { first: true as const } : {}) });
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
      ...(how.transfer ? { transfer: how.transfer } : {}),
    });
    if (idle !== null) {
      clearTimeout(idle);
      idle = null;
    }
    soon();
  });
}
