// Grounds for a page: ordered here, made in workers, so that nothing on the page waits for them.
//
//   const maker = createGroundMaker();
//   const scan = await maker.make(GROUND_RECIPES.beechFloor, { points: 1024, seed: 7 });
//   material.setValues(groundTextures(scan).maps);

import { pictureUrls } from "./addresses.ts";
import type { GroundScan } from "./finish.ts";
import { growGround, type MakeOptions } from "./make.ts";
import { groundFromPhoto, type PhotoOptions } from "./photo.ts";
import { fetchPictures, pictureOf, type GroundPictureUrls } from "./pictures.ts";
import type { GroundRecipe } from "./recipe.ts";
import type { FromGroundWorker, GroundOrder, ToGroundWorker } from "./worker.ts";

export interface OrderOptions {
  /** Told how far it is, 0 to 1. */
  onProgress?: (share: number) => void;
  /** No longer wanted: the promise is rejected at once, and the worker stops at its next breath. */
  signal?: AbortSignal;
}
export interface GroundMaker {
  /** A ground from its recipe. The same recipe, seed and number of points give the same one. */
  make(recipe: GroundRecipe, options?: MakeOptions & OrderOptions): Promise<GroundScan>;
  /** A ground from a photograph taken straight down at it. */
  fromPhoto(photo: Blob, options?: PhotoOptions & OrderOptions): Promise<GroundScan>;
  /** Stops its workers. What was ordered and has not come is rejected. */
  dispose(): void;
}
export interface GroundMakerOptions {
  /** How many are made at a time, each in a worker of its own (1). */
  workers?: number;
  /** Pictures of your own, by the names your recipes use: leaves, bits, rocks' faces. */
  pictures?: GroundPictureUrls;
}

interface Job { order: GroundOrder; options: OrderOptions; resolve(scan: GroundScan): void; reject(why: unknown): void }

export function createGroundMaker({ workers = 1, pictures }: GroundMakerOptions = {}): GroundMaker {
  const waiting: Job[] = [], bench: { worker: Worker; job: Job | null }[] = [];
  const over = () => new Error("ground: this maker is disposed of");
  let next = 1, gone = false, workerless = typeof Worker === "undefined";

  const settle = (seat: (typeof bench)[number], m: FromGroundWorker) => {
    const job = seat.job;
    if (!job || job.order.id !== m.id) return;
    if ("far" in m) { job.options.onProgress?.(m.far); return; }
    seat.job = null;
    if ("scan" in m) { job.options.onProgress?.(1); job.resolve(m.scan); } else job.reject(new Error(m.why));
    deal();
  };
  const seat = (): (typeof bench)[number] | null => {
    const idle = bench.find((s) => !s.job);
    if (idle || bench.length >= Math.max(1, workers)) return idle ?? null;
    let worker: Worker;
    try { worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "ground-maker" }); } catch { workerless = true; return null; }
    const one = { worker, job: null as Job | null };
    worker.onmessage = (e: MessageEvent<FromGroundWorker>) => settle(one, e.data);
    // (It could not be loaded, or fell over: what it held is made on the page.)
    worker.onerror = (e) => {
      e.preventDefault();
      const held = one.job;
      bench.splice(bench.indexOf(one), 1);
      worker.terminate();
      workerless = true;
      if (held) waiting.unshift(held);
      deal();
    };
    bench.push(one);
    return one;
  };
  function deal(): void {
    while (waiting.length && !gone) {
      if (workerless && !bench.length) { void onPage(waiting.shift()!).then(deal); return; }
      const at = seat();
      if (!at) { if (workerless && !bench.length) continue; return; }
      at.job = waiting.shift()!;
      at.worker.postMessage(at.job.order satisfies ToGroundWorker);
    }
  }
  /** Without workers: here, step by step, the page let in between. */
  async function onPage({ order, options, resolve, reject }: Job): Promise<void> {
    try {
      if ("photo" in order) { resolve(groundFromPhoto(await pictureOf(order.photo), order.options)); return; }
      const steps = growGround(order.recipe, await fetchPictures(order.urls), order.options);
      for (;;) {
        await new Promise((done) => setTimeout(done));
        if (options.signal?.aborted) return;
        if (gone) throw over();
        const at = steps.next();
        if (at.done) { options.onProgress?.(1); resolve(at.value); return; }
        options.onProgress?.(at.value);
      }
    } catch (e) { reject(e); }
  }
  const put = (order: GroundOrder, { onProgress, signal }: OrderOptions): Promise<GroundScan> => new Promise((resolve, reject) => {
    if (gone) { reject(over()); return; }
    if (signal?.aborted) { reject(signal.reason); return; }
    const job: Job = { order, options: { onProgress, signal }, resolve, reject };
    signal?.addEventListener("abort", () => {
      reject(signal.reason);
      const at = waiting.indexOf(job);
      if (at >= 0) waiting.splice(at, 1);
      // (The worker's own answer, that it dropped it, frees its seat.)
      for (const s of bench) if (s.job === job) s.worker.postMessage({ drop: order.id } satisfies ToGroundWorker);
    }, { once: true });
    waiting.push(job);
    deal();
  });
  return {
    make: async (recipe, { onProgress, signal, ...options } = {}) => put({ id: next++, recipe, urls: pictureUrls(recipe, pictures), options }, { onProgress, signal }),
    fromPhoto: async (photo, { onProgress, signal, ...options } = {}) => put({ id: next++, photo, options }, { onProgress, signal }),
    dispose() {
      gone = true;
      for (const j of waiting.splice(0)) j.reject(over());
      for (const s of bench.splice(0)) { s.worker.terminate(); s.job?.reject(over()); }
    },
  };
}
