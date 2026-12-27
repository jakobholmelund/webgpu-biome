// Fewer triangles for the same shape: edges closed up one by one, the one that moves the surface least first (Garland and
// Heckbert 1997). A closed edge keeps one of its own two corners, so every vertex left is one that was there, with its
// own normal and its own place round and along the wood, and nothing has to be made up between two.

/** A binary heap of edges by what closing them costs: each edge's two ends, the one that goes first, and how old they were. */
class Heap {
  size = 0;
  private cost = new Float64Array(1024);
  private slot = new Int32Array(1024);
  private made = 0;
  from = new Int32Array(1024);
  to = new Int32Array(1024);
  when = new Int32Array(1024);
  push(cost: number, from: number, to: number, when: number): void {
    if (this.made === this.from.length) {
      const more = (a: Int32Array<ArrayBuffer>) => { const b = new Int32Array(a.length * 2); b.set(a); return b; };
      const c = new Float64Array(this.cost.length * 2);
      c.set(this.cost);
      this.cost = c, this.slot = more(this.slot), this.from = more(this.from), this.to = more(this.to), this.when = more(this.when);
    }
    const e = this.made++;
    this.from[e] = from, this.to[e] = to, this.when[e] = when;
    const C = this.cost, S = this.slot;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (C[p] <= cost) break;
      C[i] = C[p], S[i] = S[p];
      i = p;
    }
    C[i] = cost, S[i] = e;
  }
  /** The cheapest edge's number (`from`, `to`, `when`). */
  pop(): number {
    const C = this.cost, S = this.slot, top = S[0];
    const n = --this.size, cost = C[n], slot = S[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && C[c + 1] < C[c]) c++;
      if (C[c] >= cost) break;
      C[i] = C[c], S[i] = S[c];
      i = c;
    }
    C[i] = cost, S[i] = slot;
    return top;
  }
}

/**
 * `index` with at most about `target` triangles, over the same vertices. No vertex moves the surface further than its own
 * `bound` (m), so where that is reached first there are more of them. Where two surfaces end corner on corner, as two tubes
 * of one trunk do, they are thinned there as one: each on its own, they would part.
 */
export function simplify(P: Float32Array, index: Uint32Array, target: number, bound?: Float32Array): Uint32Array {
  const T = index.length / 3, V = P.length / 3;
  if (T <= target) return index;
  const tri = Uint32Array.from(index);
  const dead = new Uint8Array(T);
  const around: number[][] = new Array(V);
  // (Each vertex's planes, as the ten numbers of a symmetric 4 by 4.)
  const Q = new Float64Array(V * 10);
  const plane = (v: number, a: number, b: number, c: number, d: number, w: number) => {
    const o = v * 10;
    Q[o] += w * a * a, Q[o + 1] += w * a * b, Q[o + 2] += w * a * c, Q[o + 3] += w * a * d;
    Q[o + 4] += w * b * b, Q[o + 5] += w * b * c, Q[o + 6] += w * b * d;
    Q[o + 7] += w * c * c, Q[o + 8] += w * c * d, Q[o + 9] += w * d * d;
  };
  // (A triangle's direction and twice its size, left in `n`.)
  const n = new Float64Array(4);
  const face = (a: number, b: number, c: number) => {
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
    const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z), s = l > 0 ? 1 / l : 0;
    n[0] = x * s, n[1] = y * s, n[2] = z * s, n[3] = l;
  };
  let left = 0;
  const sides = new Float64Array(T * 3);
  let S = 0;
  for (let t = 0; t < T; t++) {
    const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
    if (a === b || b === c || c === a) {
      dead[t] = 1;
      continue;
    }
    left++;
    face(a, b, c);
    const d = -(n[0] * P[a * 3] + n[1] * P[a * 3 + 1] + n[2] * P[a * 3 + 2]);
    for (let k = 0; k < 3; k++) {
      const v = tri[t * 3 + k], w = tri[t * 3 + ((k + 1) % 3)];
      (around[v] ??= []).push(t);
      plane(v, n[0], n[1], n[2], d, n[3] * 0.5);
      sides[S++] = v < w ? v * V + w : w * V + v;
    }
  }
  const keys = sides.subarray(0, S).sort();
  const heap = new Heap();
  const stamp = new Int32Array(V), gone = new Uint8Array(V);
  const costAt = (u: number, v: number): number => {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2], i = u * 10, j = v * 10;
    return (Q[i] + Q[j]) * x * x + 2 * (Q[i + 1] + Q[j + 1]) * x * y + 2 * (Q[i + 2] + Q[j + 2]) * x * z + 2 * (Q[i + 3] + Q[j + 3]) * x
      + (Q[i + 4] + Q[j + 4]) * y * y + 2 * (Q[i + 5] + Q[j + 5]) * y * z + 2 * (Q[i + 6] + Q[j + 6]) * y
      + (Q[i + 7] + Q[j + 7]) * z * z + 2 * (Q[i + 8] + Q[j + 8]) * z + Q[i + 9] + Q[j + 9];
  };
  /** The corners that lie on one another on the open edges of two surfaces, by each of them: they go together or not at all. */
  const twins: (number[] | undefined)[] = [];
  const beside = (a: number, b: number) => around[a].some((t) => !dead[t] && (tri[t * 3] === b || tri[t * 3 + 1] === b || tri[t * 3 + 2] === b));
  /** What goes where when `u`, which has twins, goes to `v`: each of them along its own surface. Nothing where one cannot. */
  const together = (u: number, v: number): [number, number][] | undefined => {
    const list: [number, number][] = [];
    for (const a of twins[u]!) {
      const b = twins[v]?.find((w) => beside(a, w));
      if (b === undefined) return undefined;
      list.push([a, b]);
    }
    return list;
  };
  const weightAt = (u: number, v: number) => Q[u * 10] + Q[u * 10 + 4] + Q[u * 10 + 7] + Q[v * 10] + Q[v * 10 + 4] + Q[v * 10 + 7];
  const costOf = (u: number, v: number): number => (twins[u] ? (together(u, v)?.reduce((s, [a, b]) => s + costAt(a, b), 0) ?? Infinity) : costAt(u, v));
  const offer = (a: number, b: number) => {
    const ab = costOf(a, b), ba = costOf(b, a), on = ab <= ba;
    const u = on ? a : b, v = on ? b : a, cost = Math.max(0, on ? ab : ba);
    if (cost === Infinity) return;
    // (Over the two's own weight the cost is a distance squared.)
    if (bound) {
      const weight = twins[u] ? together(u, v)!.reduce((s, [p, q]) => s + weightAt(p, q), 0) : weightAt(u, v);
      if (cost > bound[u] ** 2 * Math.max(1e-12, weight)) return;
    }
    heap.push(cost, u, v, stamp[a] + stamp[b]);
  };
  // (An open edge, a limb's foot in its parent, is held by a plane through it square to its triangle.)
  const there = new Map<string, number[]>();
  const onEdge = (v: number) => {
    const key = `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`, all = there.get(key);
    if (!all) there.set(key, [v]);
    else if (!all.includes(v)) all.push(v);
  };
  for (let i = 0; i < S; i++) {
    if ((i > 0 && keys[i - 1] === keys[i]) || (i + 1 < S && keys[i + 1] === keys[i])) continue;
    const b = keys[i] % V, a = (keys[i] - b) / V;
    onEdge(a), onEdge(b);
    const t = around[a].find((t) => tri[t * 3] === b || tri[t * 3 + 1] === b || tri[t * 3 + 2] === b)!;
    face(tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]);
    const ex = P[b * 3] - P[a * 3], ey = P[b * 3 + 1] - P[a * 3 + 1], ez = P[b * 3 + 2] - P[a * 3 + 2];
    const x = ey * n[2] - ez * n[1], y = ez * n[0] - ex * n[2], z = ex * n[1] - ey * n[0], l = Math.hypot(x, y, z);
    if (l === 0) continue;
    const d = -(x * P[a * 3] + y * P[a * 3 + 1] + z * P[a * 3 + 2]) / l;
    plane(a, x / l, y / l, z / l, d, l * l), plane(b, x / l, y / l, z / l, d, l * l);
  }
  // (Not the corners of one ring drawn together to a point, as a branch's end is: those close up like any others.)
  for (const all of there.values()) if (all.length > 1 && !all.some((a) => all.some((b) => a < b && beside(a, b)))) for (const v of all) twins[v] = all;
  for (let i = 0; i < S; i++) if (i === 0 || keys[i - 1] !== keys[i]) offer((keys[i] - (keys[i] % V)) / V, keys[i] % V);

  // (Which vertices are beside the one that goes, and beside the one that stays, by the number of the try.)
  const near = new Int32Array(V), shared = new Int32Array(V);
  let turn = 0;
  // Closing an edge must leave a surface: the two corners' common neighbours are just those of the triangles on the edge.
  const mayClose = (u: number, v: number): boolean => {
    turn++;
    let on = 0, common = 0;
    for (const t of around[u]) if (!dead[t]) for (let k = 0; k < 3; k++) near[tri[t * 3 + k]] = turn;
    for (const t of around[v]) if (!dead[t]) for (let k = 0; k < 3; k++) {
      const w = tri[t * 3 + k];
      if (w !== u && w !== v && near[w] === turn && shared[w] !== turn) shared[w] = turn, common++;
    }
    for (const t of around[u]) {
      if (dead[t]) continue;
      const a = tri[t * 3], b = tri[t * 3 + 1], c = tri[t * 3 + 2];
      if (a === v || b === v || c === v) {
        on++;
        continue;
      }
      // (Nor may it turn a triangle over.)
      face(a, b, c);
      const x = n[0], y = n[1], z = n[2], l = n[3];
      face(a === u ? v : a, b === u ? v : b, c === u ? v : c);
      if (l > 0 && (n[3] < 1e-12 || x * n[0] + y * n[1] + z * n[2] < 0.25)) return false;
    }
    return common === on;
  };
  const close = (u: number, v: number) => {
    gone[u] = 1;
    for (let k = 0; k < 10; k++) Q[v * 10 + k] += Q[u * 10 + k];
    const kept: number[] = [];
    for (const t of around[u]) {
      if (dead[t]) continue;
      const o = t * 3;
      if (tri[o] === v || tri[o + 1] === v || tri[o + 2] === v) {
        dead[t] = 1;
        left--;
        continue;
      }
      for (let k = 0; k < 3; k++) if (tri[o + k] === u) tri[o + k] = v;
      kept.push(t);
    }
    for (const t of around[v]) if (!dead[t]) kept.push(t);
    around[u] = [], around[v] = kept;
  };
  while (left > target && heap.size > 0) {
    const e = heap.pop(), u = heap.from[e], v = heap.to[e];
    if (gone[u] || gone[v] || heap.when[e] !== stamp[u] + stamp[v]) continue;
    const moves = twins[u] ? together(u, v) : [[u, v] as [number, number]];
    if (!moves || !moves.every(([a, b]) => mayClose(a, b))) continue;
    for (const [a, b] of moves) close(a, b);
    const stay = twins[v] ?? [v];
    for (const b of stay) stamp[b]++;
    for (const b of stay) {
      turn++;
      for (const t of around[b]) if (!dead[t]) for (let k = 0; k < 3; k++) {
        const w = tri[t * 3 + k];
        if (w !== b && near[w] !== turn) near[w] = turn, offer(b, w);
      }
    }
  }
  const out = new Uint32Array(left * 3);
  let m = 0;
  for (let t = 0; t < T; t++) if (!dead[t]) out[m++] = tri[t * 3], out[m++] = tri[t * 3 + 1], out[m++] = tri[t * 3 + 2];
  return out;
}
