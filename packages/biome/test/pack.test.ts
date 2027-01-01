import assert from "node:assert/strict";
import { test } from "node:test";
import { didNotCome } from "../lab/came.ts";
import { MissingFile, arrived, fetchMade, openPack } from "../lab/places/pack.ts";

const FAST = { responseMs: 60, stallMs: 60, retryMs: 15, attempts: 3 };

function withFetch(impl: typeof fetch, run: () => Promise<void>): Promise<void> {
  const saved = globalThis.fetch;
  globalThis.fetch = impl;
  return run().finally(() => {
    globalThis.fetch = saved;
    arrived.bytes = 0;
    arrived.active = 0;
    arrived.retries = 0;
  });
}

test("fetchMade aborts a stalled response, increments retries, and succeeds on the next attempt", async () => {
  arrived.bytes = 0;
  arrived.active = 0;
  arrived.retries = 0;
  let calls = 0;
  let sawRetry = false;
  const payload = new Uint8Array([1, 2, 3, 4, 5]);

  await withFetch(
    ((_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      if (calls === 1) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")), { once: true });
        });
      }
      if (arrived.retries > 0) sawRetry = true;
      return Promise.resolve(new Response(payload, { status: 200 }));
    }) as typeof fetch,
    async () => {
      const got = await fetchMade(["https://example.test/trees.ctrees"], FAST);
      assert.ok(got, "retry recovers stalled fetch");
      assert.deepEqual(Array.from(got), Array.from(payload));
      assert.equal(calls, 2);
      assert.equal(sawRetry, true, "arrived.retries incremented during retry");
      assert.equal(arrived.bytes, payload.length);
      assert.equal(arrived.active, 0);
      assert.equal(arrived.retries, 0);
    },
  );
});

test("fetchMade aborts a mid-stream stall, rolls back partial bytes, and retries cleanly", async () => {
  arrived.bytes = 0;
  arrived.active = 0;
  arrived.retries = 0;
  let calls = 0;
  const good = new Uint8Array([9, 8, 7, 6]);

  await withFetch(
    ((_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      if (calls === 1) {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(new Uint8Array([1, 2, 3]));
              return;
            }
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("stalled")), { once: true });
            });
          },
        });
        return Promise.resolve(new Response(stream, { status: 200 }));
      }
      return Promise.resolve(new Response(good, { status: 200 }));
    }) as typeof fetch,
    async () => {
      const got = await fetchMade(["https://example.test/trees.ctrees"], FAST);
      assert.ok(got, "retry recovers mid-stream stall");
      assert.deepEqual(Array.from(got), Array.from(good));
      assert.equal(calls, 2);
      assert.equal(arrived.bytes, good.length, "partial stalled bytes rolled back before retry");
      assert.equal(arrived.active, 0);
      assert.equal(arrived.retries, 0);
    },
  );
});

test("openPack rejects with MissingFile (didNotCome === true) after all retries stall", async () => {
  arrived.bytes = 0;
  arrived.active = 0;
  arrived.retries = 0;
  let calls = 0;

  await withFetch(
    ((_input: string | URL | Request, init?: RequestInit) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")), { once: true });
      });
    }) as typeof fetch,
    async () => {
      await assert.rejects(
        () => openPack("grove/trees.ctrees", ["https://example.test/trees.ctrees"], FAST),
        (err: unknown) => err instanceof MissingFile && didNotCome(err),
      );
      assert.equal(calls, FAST.attempts);
      assert.equal(arrived.active, 0);
      assert.equal(arrived.retries, 0);
    },
  );
});
