// The trees' workers: a few module workers (growWorker.ts) the page hands its growing and its palms' pictures to
// (work.ts), so it keeps drawing while they work, and they work side by side. Made when first wanted, let go a
// little after the last job is done. Where a worker cannot be had (no Worker, a bundler that left its module
// behind, a page that forbids it), the jobs come back refused (`WorkerGone`) and the page does them itself.

import { type Job } from "./work.ts";

/** A job no worker could take: do it on the page. */
export class WorkerGone extends Error {}

interface Waiting {
  job: Job;
  first?: boolean;
  transfer?: Transferable[];
  resolve(value: unknown): void;
  reject(err: unknown): void;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  /** The job it is doing. */
  doing: (Waiting & { id: number }) | null;
}

/** How long after its last job the workers are let go (ms). */
const IDLE_MS = 3000;
/** How long a worker may take to load its modules before it is taken for one that never will (ms). */
const LOAD_MS = 30000;

let slots: Slot[] = [];
const queue: Waiting[] = [];
let most = 1;
let broken = false;
let nextId = 1;
let idle: ReturnType<typeof setTimeout> | null = null;

/** How many workers to grow with by default: the cores less two (the page's, and the graphics'), one to six. */
export function defaultWorkers(): number {
  const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(6, cores - 2));
}

/** Whether there are workers to be had on this page (none once one failed to load). */
export function canUseWorkers(): boolean {
  return !broken && typeof Worker !== "undefined";
}

/** Give up on workers for this page: every job waiting or being done is refused, to be done on the page. */
function breakDown(): void {
  broken = true;
  const refused = [...queue.splice(0), ...slots.flatMap((s) => (s.doing ? [s.doing] : []))];
  for (const s of slots) s.worker.terminate();
  slots = [];
  for (const w of refused) w.reject(new WorkerGone("webgpu-trees: no worker could be had"));
}

function spawn(): Slot | null {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./growWorker.ts", import.meta.url), { type: "module", name: "webgpu-trees" });
  } catch {
    breakDown();
    return null;
  }
  const slot: Slot = { worker, ready: false, doing: null };
  const loading = setTimeout(() => {
    if (!slot.ready) breakDown();
  }, LOAD_MS);
  worker.onmessage = (e: MessageEvent<{ ready?: true; id?: number; ok?: boolean; value?: unknown; error?: string }>) => {
    const d = e.data;
    slot.ready = true;
    clearTimeout(loading);
    if (d.ready) return;
    const w = slot.doing;
    if (!w || w.id !== d.id) return;
    slot.doing = null;
    if (d.ok) w.resolve(d.value);
    else w.reject(new Error(d.error));
    pump();
  };
  worker.onerror = (e) => {
    e.preventDefault();
    // (A job that threw is answered as such; an error here is the worker's own: its modules did not load.)
    breakDown();
  };
  worker.onmessageerror = () => breakDown();
  slots.push(slot);
  return slot;
}

/** Hand waiting jobs to free workers, making more up to `most`; let them all go once none is busy for a while. */
function pump(): void {
  if (idle !== null) {
    clearTimeout(idle);
    idle = null;
  }
  while (queue.length > 0 && !broken) {
    const slot = slots.find((s) => !s.doing) ?? (slots.length < most ? spawn() : null);
    if (!slot) break;
    const w = queue.shift()!;
    const id = nextId++;
    slot.doing = { ...w, id };
    slot.worker.postMessage({ id, job: w.job }, w.transfer ?? []);
  }
  if (slots.length > 0 && queue.length === 0 && slots.every((s) => !s.doing)) {
    idle = setTimeout(letWorkersGo, IDLE_MS);
  }
}

/** Let the workers go now (a later job makes them again). Jobs being done are refused. */
export function letWorkersGo(): void {
  if (idle !== null) {
    clearTimeout(idle);
    idle = null;
  }
  const doing = slots.flatMap((s) => (s.doing ? [s.doing] : []));
  for (const s of slots) s.worker.terminate();
  slots = [];
  for (const w of doing) w.reject(new WorkerGone("webgpu-trees: the workers were let go"));
}

/**
 * Do a job in a worker, with up to `workers` of them at work. Refused (`WorkerGone`) where no worker can be had.
 * `first`: ahead of the jobs waiting (they are waited on longest). `transfer`: the job's buffers, handed over.
 */
export function inWorker<T>(job: Job, workers: number, how: { first?: boolean; transfer?: Transferable[] } = {}): Promise<T> {
  if (!canUseWorkers()) return Promise.reject(new WorkerGone("webgpu-trees: no worker could be had"));
  most = Math.max(most, Math.floor(workers));
  return new Promise<T>((resolve, reject) => {
    const w: Waiting = { job, resolve: resolve as (v: unknown) => void, reject, ...(how.transfer ? { transfer: how.transfer } : {}) };
    if (how.first) queue.splice(queue.findIndex((q) => !q.first) < 0 ? queue.length : queue.findIndex((q) => !q.first), 0, { ...w, first: true });
    else queue.push(w);
    pump();
  });
}
