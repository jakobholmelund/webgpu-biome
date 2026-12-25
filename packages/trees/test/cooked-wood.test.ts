// A compact cooked pack holds its trees grown and lit, not their wood built. A load has the workers build it (work.ts
// `wood`), or builds it on the page a tree at a turn, and the trees are those `createTrees` makes of the same pack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Job, runJob } from "../src/work.ts";

/** A pretend Worker that does its jobs, here: what it is posted is cloned and handed over as a real one's is. */
class DoingWorker {
  static did: string[] = [];
  /** Whether it dies of its first job. */
  static fails = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() {
    setTimeout(() => this.onmessage?.({ data: { ready: true } }), 1);
  }
  postMessage(m: { jobs?: { id: number; job: Job }[] }, transfer: ArrayBuffer[] = []): void {
    if (!m.jobs) return;
    const { jobs } = structuredClone({ jobs: m.jobs }, { transfer });
    setTimeout(async () => {
      if (DoingWorker.fails) return this.onerror?.({ preventDefault() {} });
      for (const { id, job } of jobs) {
        DoingWorker.did.push(job.kind);
        this.onmessage?.({ data: { id, ok: true, value: await runJob(job), at: 0, ms: 0, by: 0 } });
      }
    });
  }
  terminate(): void {}
}
(globalThis as { Worker?: unknown }).Worker = DoingWorker;

const { ALL_SPECIES, cloneSpecies, cookTrees, createTrees, createTreesAsync, extractNearWoodTrianglesCpu, packCookedTrees, unpackCookedTrees } = await import("../src/index.ts");

const species = ["Silver birch", "Douglas fir", "Gorse"].map((n) => cloneSpecies(ALL_SPECIES.find((s) => s.name === n)!));
const trees = species.map((s, i) => ({ x: i * 20, y: 0, z: 0, species: i, height: s.height * 0.6, seed: 7 + i }));
const options = { species, trees, growthModel: "cambium", look: "stylized" } as const;
const bytes = packCookedTrees(cookTrees(options, { includeGeometry: false }));

async function sameTrees(workers: number | false): Promise<void> {
  const cooked = unpackCookedTrees(bytes);
  const was = structuredClone(cooked.variants.map((v) => v.grown.skeleton));
  const whole = createTrees({ ...options, cooked: unpackCookedTrees(bytes) });
  const told: number[] = [];
  const made = await createTreesAsync({ ...options, cooked }, { workers, cache: false, progress: (n) => told.push(n) });
  try {
    assert.deepEqual(told, species.map((_, i) => i + 1));
    // (Its buffers are its own still, not gone with a job.)
    assert.deepEqual(made.grown.map((g) => g.skeleton), was);
    for (let i = 0; i < trees.length; i++) {
      const a = extractNearWoodTrianglesCpu(made, i);
      assert.ok(a.positions.length > 0);
      assert.deepEqual(a, extractNearWoodTrianglesCpu(whole, i), species[i].name);
    }
  } finally {
    made.dispose();
    whole.dispose();
  }
}

test("the wood of a cooked pack is built a tree at a turn where there are no workers", async () => {
  await sameTrees(false);
  assert.deepEqual(DoingWorker.did, []);
});

test("the workers build the wood of a cooked pack, and grow nothing", async () => {
  await sameTrees(2);
  assert.deepEqual(DoingWorker.did, ["wood", "wood", "wood"]);
});

test("the page builds the wood of a cooked pack whose workers are lost", async () => {
  DoingWorker.fails = true;
  await sameTrees(2);
});
