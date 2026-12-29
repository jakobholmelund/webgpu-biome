// The top of a silver birch: leafy to its end, and in the looks that draw clumps, with its clumps where its leaves are.
//
//   node --test test/cambium-birch-tops.test.ts
import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, growCambiumTree, type GrownTree, type TreeSize, type TwigInstances } from "../src/index.ts";
import { drawnTogether } from "../src/cambium/clumps.ts";
import { spraysThatShow } from "../src/cambium/overlap.ts";
import { TIER_SHAPES, woodLines } from "../src/geometry.ts";
import type { Clumps } from "../src/tree.ts";

const birch = ALL_SPECIES.find((s) => s.name === "Silver birch")!;
const open = (height: number): TreeSize => ({ height, crownRadius: height * 0.27, crownBase: height * 0.18, trunkRadius: height * 0.0062 + Math.max(0, height - 6) ** 1.5 * 0.0024 });
const grown = new Map<string, GrownTree>();
const grow = (height: number, seed: number, ideal = 0): GrownTree => {
  const key = `${height} ${seed} ${ideal}`;
  if (!grown.has(key)) grown.set(key, growCambiumTree(birch, open(height), seed, undefined, { ideal }));
  return grown.get(key)!;
};
/** Where a spray's leaves are: along it, from its foot to near its end. */
const leaves = (t: TwigInstances): number[][] => Array.from({ length: 4 * t.count }, (_, q) => {
  const k = q >> 2, f = ((q & 3) / 3) * 0.95 * t.scale[k];
  return [t.x[k] + f * t.dx[k], t.y[k] + f * t.dy[k], t.z[k] + f * t.dz[k]];
});

test("a slim birch's leader is leafy to its end, and is one end", () => {
  const shapes = new Set<string>();
  for (const height of [6, 9, 11, 12]) for (const [seed, ideal] of [[41, 0], [42, 0], [43, 1], [44, 1]]) {
    const { skeleton: s, cambium } = grow(height, seed, ideal), t = cambium!.twigs, all = leaves(t);
    let end = 0;
    for (let i = 1; i < s.count; i++) if (s.order[i] === 0 && s.y[i] > s.y[end]) end = i;
    const near = (x: number, y: number, z: number, r: number) => all.some((p) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < r);
    // Down its last stretch no bare piece as long as a hand and a half.
    let bare = 0, most = 0;
    for (let i = end; s.parent[i] >= 0 && s.y[i] > 0.93 * s.y[end]; i = s.parent[i]) {
      const p = s.parent[i], long = Math.hypot(s.x[i] - s.x[p], s.y[i] - s.y[p], s.z[i] - s.z[p]), n = Math.ceil(long / 0.02);
      for (let k = 0; k < n; k++) {
        const f = k / n;
        bare = near(s.x[i] + f * (s.x[p] - s.x[i]), s.y[i] + f * (s.y[p] - s.y[i]), s.z[i] + f * (s.z[p] - s.z[i]), 0.22) ? 0 : bare + long / n;
        most = Math.max(most, bare);
      }
    }
    assert.ok(most < 0.2, `${height} m, seed ${seed}: ${most.toFixed(2)} m of its top is bare`);
    // And there is more there than one tuft: leaves on several sides of it.
    const round = new Set<number>();
    for (const [x, y, z] of all) if (y > s.y[end] - 0.07 * height && y < s.y[end] + 0.05 && Math.hypot(x - s.x[end], z - s.z[end]) > 0.05 && Math.hypot(x - s.x[end], z - s.z[end]) < 0.7) round.add(Math.floor((Math.atan2(z - s.z[end], x - s.x[end]) / Math.PI + 1) * 3));
    assert.ok(round.size >= 4, `${height} m, seed ${seed}: leaves on ${round.size} of 6 sides of its top`);
    shapes.add([...round].sort().join() + all.filter((p) => p[1] > s.y[end] - 0.07 * height).length);
  }
  assert.ok(shapes.size > 10, `${shapes.size} different tops of 16`);
});

test("a birch's clumps go as far as its leaves do, and hang together", () => {
  for (const [height, seed, ideal] of [[9, 43, 1], [14, 51, 0], [14, 52, 1], [18, 53, 0], [18, 54, 1]]) {
    const { clumps: c, cambium } = grow(height, seed, ideal), t = cambium!.twigs, high = 0.75 * height;
    let top = 0, off = 0;
    for (let k = 0; k < t.count; k++) {
      const p = [t.x[k] + 0.5 * t.scale[k] * t.dx[k], t.y[k] + 0.5 * t.scale[k] * t.dy[k], t.z[k] + 0.5 * t.scale[k] * t.dz[k]];
      if (p[1] < high) continue;
      top++;
      let gap = Infinity;
      for (let i = 0; i < c.count; i++) gap = Math.min(gap, Math.hypot(p[0] - c.x[i], p[1] - c.y[i], p[2] - c.z[i]) - 1.5 * c.radius[i]);
      if (gap > 0) off++;
    }
    assert.ok(top > 40 && off < 0.45 * top, `${height} m, seed ${seed}: ${off} of the ${top} sprays of its top are not by a clump`);
    // (Each from the first on, through those it touches.)
    const at = [0], seen = new Set(at);
    for (const a of at) for (let b = 0; b < c.count; b++) if (!seen.has(b) && Math.hypot(c.x[a] - c.x[b], c.y[a] - c.y[b], c.z[a] - c.z[b]) < 0.75 * (c.radius[a] + c.radius[b])) { seen.add(b); at.push(b); }
    assert.ok(seen.size > 0.99 * c.count, `${height} m, seed ${seed}: ${c.count - seen.size} of ${c.count} clumps stand clear of the crown`);
    // Its top is in the open and its middle in the shade.
    const mean = (of: number[]) => of.reduce((p, i) => p + c.depth[i], 0) / of.length, up = Array.from({ length: c.count }, (_, i) => i).sort((a, b) => c.y[b] - c.y[a]);
    assert.ok(mean(up.slice(0, 20)) < mean(up.slice(100, 200)) - 0.12, `${height} m, seed ${seed}: its top as dark as its middle`);
  }
});

test("clumps that stand clear are drawn in to the crown, with those they hang together with, and no others move", () => {
  const f = (v: number[]) => Float32Array.from(v), n = 6;
  const c = { count: n, x: f([0, 0.5, 1, 4, 4.5, -2.2]), y: f([5, 5, 5, 5, 5, 5]), z: f([0, 0, 0, 0, 0, 0]), radius: f([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) } as unknown as Clumps, out = drawnTogether(c);
  assert.deepEqual([...out.x.slice(0, 3)], [0, 0.5, 1]);
  assert.ok(Math.abs(out.x[4] - out.x[3] - 0.5) < 1e-6 && out.x[3] > 1 && out.x[3] < 3, `${out.x}`);
  assert.ok(out.x[5] > -1);
});

test("in a look that draws clumps no thread of a birch hangs outside them", () => {
  const tree = grow(18, 54, 1), { skeleton: s, clumps: c } = tree, inn = (x: number, y: number, z: number) => { for (let i = 0; i < c.count; i++) if (Math.hypot(x - c.x[i], y - c.y[i], z - c.z[i]) < 1.15 * c.radius[i]) return true; return false; };
  let threads = 0;
  const { line } = woodLines(tree, TIER_SHAPES[0]);
  for (let i = 1; i < s.count; i++) {
    const p = s.parent[i];
    if (p < 0 || s.radius[i] > 0.004 || !line[i] || inn((s.x[i] + s.x[p]) / 2, (s.y[i] + s.y[p]) / 2, (s.z[i] + s.z[p]) / 2)) continue;
    threads++;
  }
  assert.equal(threads, 0);
});

test("a birch's shoots are the ones of its sprays", () => {
  for (const [height, seed, ideal] of [[9, 43, 1], [18, 54, 1]]) {
    const { grafts: g, cambium } = grow(height, seed, ideal), t = cambium!.twigs;
    let far = 0;
    for (let i = 0; i < g!.count; i++) {
      let near = Infinity;
      for (let k = 0; k < t.count; k++) near = Math.min(near, Math.hypot(g!.x[i] - t.x[k], g!.y[i] - t.y[k], g!.z[i] - t.z[k]));
      if (near > 0.12) far++;
    }
    assert.ok(far <= 0.01 * g!.count, `${height} m: ${far} of ${g!.count} shoots have no spray by them`);
  }
});

test("two sprays apart both show, on a tall bare stem as low down", () => {
  // (Looked up into from below, a crown 40 m up fell out of its own picture and into the one before it.)
  const f = (v: number[]) => Float32Array.from(v);
  for (let apart = 2; apart <= 14; apart += 0.5) for (let x = -1.5; x <= 1.5; x += 0.5) for (let u = -1.5; u <= 1.5; u += 0.5) for (const y of [1, 40]) {
    const two = { count: 2, x: f([x, u]), y: f([y + apart, y]), z: f([0, 0]), dx: f([1, 1]), dy: f([0, 0]), dz: f([0, 0]), upx: f([0, 0]), upy: f([1, 1]), upz: f([0, 0]), scale: f([0.5, 0.5]) } as unknown as TwigInstances;
    assert.equal(spraysThatShow(two, 0.98).length, 2, `${apart} m apart, ${y} m up, at ${x} and ${u}`);
  }
});
