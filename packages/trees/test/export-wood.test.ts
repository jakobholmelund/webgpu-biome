// A tree's wood in fewer triangles, for a file: what fits together as it is drawn still does.
import assert from "node:assert/strict";
import { test } from "node:test";
import { simplify } from "../src/export/simplify.ts";
import { type WoodStyle, woodMesh, woodPoints } from "../src/export/wood.ts";
import type { GrownTree } from "../src/tree.ts";

test("two tubes that meet end to end still meet when there are fewer triangles", () => {
  // One trunk in two tubes, thicker where they meet, with a ring of its own on each side of the seam.
  const position: number[] = [], index: number[] = [], S = 18, R = 12;
  for (const from of [0, 2]) {
    const first = position.length / 3;
    for (let r = 0; r <= R; r++) for (let s = 0; s < S; s++) {
      const y = from + (2 * r) / R, wide = 0.3 + 0.05 * Math.sin((y / 4) * Math.PI) + 0.004 * Math.sin(7 * s + 3 * from);
      const at = r === (from ? 0 : R) ? 0.35 : wide;
      position.push(at * Math.cos((s / S) * 2 * Math.PI), y, at * Math.sin((s / S) * 2 * Math.PI));
    }
    for (let r = 0; r < R; r++) for (let s = 0; s < S; s++) {
      const a = first + r * S + s, b = first + r * S + ((s + 1) % S);
      index.push(a, a + S, b, b, a + S, b + S);
    }
  }
  const P = Float32Array.from(position), half = P.length / 6, few = simplify(P, Uint32Array.from(index), 40);
  assert.ok(few.length / 3 <= 42, String(few.length / 3));
  const seam = (low: boolean) => [...new Set(few)].filter((i) => i < half === low && P[i * 3 + 1] === 2).map((i) => `${P[i * 3]},${P[i * 3 + 2]}`).sort();
  assert.ok(seam(true).length >= 3 && seam(true).length < S, String(seam(true).length));
  assert.deepEqual(seam(true), seam(false), "the two have the same corners there");
});

test("a limb still grows out of its trunk when there are fewer triangles: the edge of its foot stays inside it", () => {
  // A stout trunk with four limbs, as the grower hands one over, and crooked twigs that would have the triangles for themselves.
  const nodes = Array.from({ length: 13 }, (_, k) => [0, 0.5 * k, 0, 0.42 - 0.012 * k, k - 1, 0]);
  const branch = (from: number, r: number, lean: number, turn: number, pieces: number, step: number, crooked: number) => {
    const [a, b] = [(lean * Math.PI) / 180, (turn * Math.PI) / 180], first = nodes.length, [x, y, z] = nodes[from];
    for (let k = 1; k <= pieces; k++) nodes.push([x + step * k * Math.sin(a) * Math.sin(b) + crooked * Math.sin(5 * k + turn), y + step * k * Math.cos(a) + crooked * Math.sin(3 * k), z + step * k * Math.sin(a) * Math.cos(b) + crooked * Math.cos(4 * k + turn), r * (1 - (0.3 * k) / pieces), k === 1 ? from : nodes.length - 1, first]);
  };
  for (const [from, r, lean, turn] of [[5, 0.16, 50, 0], [7, 0.12, 70, 130], [8, 0.2, 38, 240], [10, 0.09, 62, 40]]) branch(from, r, lean, turn, 6, 0.5, 0);
  // (Well out on the limbs: a twig starts inside its limb with an open end of its own.)
  for (let q = 0; q < 48; q++) branch(15 + 6 * (q % 4) + ((q >> 2) % 4), 0.014, 60, 47 * q, 14, 0.09, 0.02);
  const of = (k: number) => Float32Array.from(nodes, (n) => n[k]), parent = Int32Array.from(nodes, (n) => n[4]), along = new Float32Array(nodes.length), none = new Float32Array();
  nodes.forEach(([x, y, z], i) => { const p = parent[i]; if (p >= 0) along[i] = along[p] + Math.hypot(x - nodes[p][0], y - nodes[p][1], z - nodes[p][2]); });
  const grown = {
    size: { height: 10, crownBase: 3, crownRadius: 3, trunkRadius: 0.42 },
    skeleton: { count: nodes.length, x: of(0), y: of(1), z: of(2), radius: of(3), parent, along, limb: Int32Array.from(nodes, (n) => n[5]), order: Uint8Array.from(nodes, (n) => (n[5] ? 1 : 0)) },
    clumps: { count: 0, node: new Int32Array(), x: none, y: none, z: none, radius: none, depth: none, nx: none, ny: none, nz: none, tx: none, ty: none, tz: none },
    cambium: {},
    singleStem: true,
  } as unknown as GrownTree;
  const style = { look: {}, bark: { tileCm: [60, 120] }, twig: { from: 0.01, to: 0.03, lower: [1, 1, 1], upper: [1, 1, 1] }, dead: [1, 1, 1] } as unknown as WoodStyle;
  const points = woodPoints(grown), wind = { wood: (_n: number, _x: number, _y: number, _z: number, to: number[]) => void to.splice(0, 4, 0, 0, 0, 0), spray: () => {} };
  const [{ position: P, index }] = woodMesh(points, grown, style, wind, 1800, 0.006, { bark: 0, upper: 0 });
  assert.ok(index.length / 3 < 1900, String(index.length / 3));
  // Its open edges, corner on corner where the file has a corner twice: the feet's, the trunk's ends and the limbs'.
  const place = (i: number) => `${P[i * 3].toFixed(4)},${P[i * 3 + 1].toFixed(4)},${P[i * 3 + 2].toFixed(4)}`, sides = new Map<string, number[]>();
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const [a, b] = [index[t + k], index[t + ((k + 1) % 3)]], key = [place(a), place(b)].sort().join(" ");
    sides.set(key, [...(sides.get(key) ?? []), a, b]);
  }
  const rim = [...new Set([...sides.values()].filter((s) => s.length === 2).flat())].filter((i) => P[i * 3 + 1] > 0.5 && P[i * 3 + 1] < 5.5 && Math.hypot(P[i * 3], P[i * 3 + 2]) > 0.15 && Math.hypot(P[i * 3], P[i * 3 + 2]) < 0.6);
  let out = 0;
  for (const i of rim) {
    // (From the trunk's middle to the corner, level: the trunk's surface must not lie between.)
    const [x, y, z] = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [P[index[t + k] * 3], P[index[t + k] * 3 + 1] - y, P[index[t + k] * 3 + 2]]);
      if ([a, b, c].some((q) => Math.hypot(q[0] - x, q[1], q[2] - z) < 1e-4)) continue;
      const [u, v] = [b.map((q, k) => q - a[k]), c.map((q, k) => q - a[k])], h = [-z * v[1], z * v[0] - x * v[2], x * v[1]], det = u[0] * h[0] + u[1] * h[1] + u[2] * h[2];
      if (Math.abs(det) < 1e-12) continue;
      const s = a.map((q) => -q), q = [s[1] * u[2] - s[2] * u[1], s[2] * u[0] - s[0] * u[2], s[0] * u[1] - s[1] * u[0]];
      const m = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det, w = (x * q[0] + z * q[2]) / det, far = (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]) / det;
      if (m >= 0 && w >= 0 && m + w <= 1 && far > 0) out = Math.max(out, (1 - far) * Math.hypot(x, z));
    }
  }
  assert.ok(rim.length > 12, `${rim.length} corners on the feet's edges`);
  assert.ok(out < 0.002, `an edge stands ${(out * 100).toFixed(1)} cm out of the trunk`);
});
