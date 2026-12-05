// A worker of the trees' (workers.ts): it does the jobs it is sent (work.ts) and hands back what they made, its
// buffers transferred, not copied.

import { type Job, buffersOf, runJob } from "./work.ts";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; job: Job }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, job } = e.data;
  runJob(job).then(
    (value) => scope.postMessage({ id, ok: true, value }, buffersOf(value)),
    (err: unknown) => scope.postMessage({ id, ok: false, error: err instanceof Error ? (err.stack ?? err.message) : String(err) }),
  );
};
// (Its modules are in: the page may count on it.)
scope.postMessage({ ready: true });
