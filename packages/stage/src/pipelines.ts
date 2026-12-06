// Non-blocking async WebGPU render/compute pipeline compilation wrapper (tested against three 0.187.0).

import type * as THREE from "three/webgpu";

interface PipelinesLike {
  getForRender(renderObject: unknown, promises?: Promise<void>[] | null): unknown;
  getForCompute(computeNode: unknown, bindings: unknown, promises?: Promise<void>[] | null): unknown;
  isReady(renderObject: unknown): boolean;
}

interface BackendLike {
  get(o: object): { pipeline?: unknown };
  compute(group: unknown, computeNode: object, bindings: unknown, pipeline: object, dispatchSize?: unknown): void;
}

export interface AsyncPipelines {
  async(draw: () => void, watch?: object): number;
  pending(): number;
  settled(limitMs: number): Promise<boolean>;
}

const hooked = new WeakMap<object, AsyncPipelines>();

export function makePipelinesAsync(renderer: THREE.WebGPURenderer): AsyncPipelines | null {
  const done = hooked.get(renderer);
  if (done) return done;
  const r = renderer as unknown as {
    _pipelines?: PipelinesLike;
    backend?: BackendLike;
    compute: (nodes: unknown, size?: unknown) => unknown;
  };
  const pipelines = r._pipelines;
  const backend = r.backend;
  if (
    !pipelines ||
    !backend ||
    typeof pipelines.getForRender !== "function" ||
    typeof pipelines.getForCompute !== "function" ||
    typeof pipelines.isReady !== "function" ||
    typeof backend.compute !== "function"
  ) {
    return null;
  }

  let inside = 0;
  let skipped = 0;
  let watched: object | null = null;
  let watchedSkipped = 0;
  let pending = 0;
  let waiters: (() => void)[] = [];
  const track = (made: Promise<void>[]): void => {
    if (made.length === 0) return;
    pending += made.length;
    void Promise.all(made).then(() => {
      pending -= made.length;
      if (pending === 0) {
        const w = waiters;
        waiters = [];
        for (const f of w) f();
      }
    });
  };

  const forRender = pipelines.getForRender.bind(pipelines);
  pipelines.getForRender = (renderObject, promises = null) => {
    if (promises || inside === 0) return forRender(renderObject, promises);
    const made: Promise<void>[] = [];
    const out = forRender(renderObject, made);
    track(made);
    return out;
  };

  const isReady = pipelines.isReady.bind(pipelines);
  pipelines.isReady = (renderObject) => {
    const ready = isReady(renderObject);
    if (!ready && inside > 0) {
      skipped++;
      if (watched !== null && (renderObject as { object?: unknown }).object === watched) watchedSkipped++;
    }
    return ready;
  };

  const making = new WeakMap<object, Promise<void>>();
  const forCompute = pipelines.getForCompute.bind(pipelines);
  pipelines.getForCompute = (computeNode, bindings, promises = null) => {
    if (promises || inside === 0) return forCompute(computeNode, bindings, promises);
    const made: Promise<void>[] = [];
    const out = forCompute(computeNode, bindings, made) as object;
    if (made.length > 0) {
      track(made);
      making.set(out, Promise.all(made).then(() => undefined));
    }
    return out;
  };

  const waiting = new Map<object, unknown>();
  const dispatch = backend.compute.bind(backend);
  backend.compute = (group, computeNode, bindings, pipeline, dispatchSize = null) => {
    if (backend.get(pipeline).pipeline) {
      waiting.delete(computeNode);
      dispatch(group, computeNode, bindings, pipeline, dispatchSize);
      return;
    }
    const first = !waiting.has(computeNode);
    waiting.set(computeNode, dispatchSize);
    const wait = making.get(pipeline);
    if (!first || !wait) return;
    void wait.then(() => {
      if (!waiting.has(computeNode)) return;
      const size = waiting.get(computeNode);
      waiting.delete(computeNode);
      if (backend.get(pipeline).pipeline) r.compute(computeNode, size ?? null);
    });
  };

  const h: AsyncPipelines = {
    async: (draw, watch) => {
      const before = skipped;
      const outer = { watched, watchedSkipped };
      if (watch) {
        watched = watch;
        watchedSkipped = 0;
      }
      inside++;
      try {
        draw();
      } finally {
        inside--;
      }
      const n = watch ? watchedSkipped : skipped - before;
      if (watch) ({ watched, watchedSkipped } = outer);
      if (inside === 0) skipped = 0;
      return n;
    },
    pending: () => pending,
    settled: (limitMs) =>
      pending === 0
        ? Promise.resolve(true)
        : new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), limitMs);
            waiters.push(() => {
              clearTimeout(timer);
              resolve(true);
            });
          }),
  };
  hooked.set(renderer, h);
  return h;
}

export function pipelinesOf(renderer: THREE.WebGPURenderer): AsyncPipelines | null {
  return hooked.get(renderer) ?? null;
}

export function gpuSettled(renderer: THREE.WebGPURenderer, limitMs: number): Promise<boolean> {
  const device = (
    renderer.backend as unknown as { device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } } } | undefined
  )?.device;
  const done = device?.queue?.onSubmittedWorkDone?.();
  if (!done) return Promise.resolve(true);
  return Promise.race([
    done.then(() => true),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), limitMs)),
  ]);
}
