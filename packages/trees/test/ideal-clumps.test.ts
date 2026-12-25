import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree } from "../src/index.ts";

const grow = (name: string, ideal: number) => {
  const s = ALL_SPECIES.find((q) => q.name === name)!;
  return growCambiumTree(s, s, 29, undefined, { ideal });
};
const leaf = (r: Float32Array) => r.reduce((p, q) => p + q * q, 0);

test("an ideal crown's clumps lie on its sprays, face out of it and hold the leaf its kind has", () => {
  for (const [name, fill] of [["Black alder", 1], ["Douglas fir", 1.5]] as const) {
    const natural = grow(name, 0), { clumps: c, clumpEthylene, skeleton: sk, cambium } = grow(name, 1), t = cambium!.twigs;
    assert.ok(Math.abs(c.count / (natural.clumps.count * fill) - 1) < 0.1, `${name}: ${c.count} clumps`);
    if (clumpEthylene) assert.equal(clumpEthylene.length, c.count);
    // (Its ideal genes may grow another crown; its leaf stays near its kind's.)
    assert.ok(Math.abs(leaf(c.radius) / (leaf(natural.clumps.radius) * fill) - 1) < 0.25, `${name}: its leaf`);
    let out = 0, bare = 0;
    for (let i = 0; i < c.count; i++) {
      assert.ok(c.node[i] >= 0 && c.node[i] < sk.count);
      assert.ok(c.y[i] >= 0.95 * c.radius[i], `${name}: a clump in the ground`);
      assert.ok(Math.abs(Math.hypot(c.nx[i], c.ny[i], c.nz[i]) - 1) < 1e-3 && Math.abs(Math.hypot(c.tx[i], c.ty[i], c.tz[i]) - 1) < 1e-3);
      assert.ok(c.depth[i] >= 0 && c.depth[i] <= 1);
      if (c.nx[i] * c.x[i] + c.nz[i] * c.z[i] > 0) out++;
      let near = Infinity;
      for (let k = 0; k < t.count; k++) near = Math.min(near, Math.hypot(t.x[k] - c.x[i], t.y[k] - c.y[i], t.z[k] - c.z[i]));
      if (near > c.radius[i] + 0.3) bare++;
    }
    assert.ok(out > 0.7 * c.count, `${name}: ${out} of ${c.count} face out`);
    assert.ok(bare < 0.02 * c.count, `${name}: ${bare} clumps with no spray by them`);
  }
});

test("a natural crown's clumps are left as they grew", () => {
  const a = grow("Black alder", 0).clumps, s = ALL_SPECIES.find((q) => q.name === "Black alder")!, b = growCambiumTree(s, s, 29).clumps;
  assert.deepEqual(a, b);
});
