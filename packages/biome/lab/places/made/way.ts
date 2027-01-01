// The way a foot path takes: the least trouble from place to place, round water and never straight up a slope.

type Point = readonly [number, number];

/** Through `points`, over a grid of `cell` metres. `free`: whether one may walk there. `grade`: the rise that is as much trouble as going twice as far. Null where there is no way. */
export function wayThrough(points: readonly Point[], heightAt: (x: number, z: number) => number, free: (x: number, z: number) => boolean, grade = 0.09, half = 116, cell = 4): Point[] | null {
  const n = Math.round((2 * half) / cell) + 1, at = (k: number): Point => [-half + (k % n) * cell, -half + Math.floor(k / n) * cell];
  const high = new Float32Array(n * n), open = new Uint8Array(n * n);
  for (let k = 0; k < n * n; k++) { const [x, z] = at(k); high[k] = heightAt(x, z); open[k] = free(x, z) ? 1 : 0; }
  /** The open point of the grid nearest to a place. */
  const near = ([x, z]: Point) => { let best = -1, least = Infinity; for (let k = 0; k < n * n; k++) if (open[k]) { const [a, b] = at(k), d = (a - x) ** 2 + (b - z) ** 2; if (d < least) { least = d; best = k; } } return best; };
  const line: Point[] = [points[0]];
  for (let leg = 1; leg < points.length; leg++) {
    const from = near(points[leg - 1]), to = near(points[leg]);
    if (from < 0 || to < 0) return null;
    const cost = new Float64Array(n * n).fill(Infinity), back = new Int32Array(n * n).fill(-1), done = new Uint8Array(n * n), rows: number[][] = [[from]];
    cost[from] = 0;
    for (let b = 0; b < rows.length && !done[to]; b++) for (const row = (rows[b] ??= []); row.length;) {
      const k = row.pop()!;
      if (done[k] || Math.floor(cost[k]) !== b) continue;
      done[k] = 1;
      const i = k % n, j = Math.floor(k / n);
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        // (To its eight neighbours, and by a knight's move.)
        const far = Math.hypot(di, dj), a = i + di, c = j + dj;
        if (!far || (far > 1.5 && Math.abs(di * dj) !== 2) || a < 0 || c < 0 || a >= n || c >= n) continue;
        const q = c * n + a, run = far * cell, sum = cost[k] + run * (1 + (Math.abs(high[q] - high[k]) / run / grade) ** 2) + 1e-3;
        if (!open[q] || sum >= cost[q]) continue;
        cost[q] = sum;
        back[q] = k;
        (rows[Math.floor(sum)] ??= []).push(q);
      }
    }
    if (cost[to] === Infinity) return null;
    const part: Point[] = [];
    for (let k = back[to]; k >= 0 && k !== from; k = back[k]) part.push(at(k));
    line.push(...part.reverse(), points[leg]);
  }
  // Two rounds of cutting its corners.
  let l = line;
  for (let round = 0; round < 2; round++) {
    const o: Point[] = [l[0]];
    for (let i = 1; i < l.length; i++) { const p = l[i - 1], q = l[i]; o.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25], [p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75]); }
    o.push(l[l.length - 1]);
    l = o;
  }
  return l;
}
