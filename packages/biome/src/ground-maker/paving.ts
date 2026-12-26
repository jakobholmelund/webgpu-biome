// Ground laid by hand: setts and bricks in rows, bricks two by two at right angles, slabs of no shape fitted together. Each
// stone is its own: a little higher or lower than its neighbours, tipped, worn round at its edges. What lies between them is
// the bed, so moss, sand and leaves find the joints by themselves.

import { GROUND_KINDS, clamp01, linearOf, noiseField, randomFrom, smooth, speckAt, wrapped, type GroundField, type Rgb } from "./field.ts";
import type { GroundTile } from "./cuts.ts";
import type { GroundPaving } from "./recipe.ts";

interface Piece { /** Its number. */ id: number; /** How far in from its edge (m), and where in it: from its middle, along the ground (m). */ off: number; x: number; y: number }

/** How far inside a rectangle with round corners a point is (m). */
const inside = (x: number, y: number, a: number, b: number, r: number): number => {
  const p = Math.abs(x) - a + r, q = Math.abs(y) - b + r;
  return r - Math.hypot(Math.max(p, 0), Math.max(q, 0)) - Math.min(0, Math.max(p, q));
};

/** Finds the piece a place lies on, for each way of laying them. `size`: how wide the ground is (m). Whole pieces go into it, so that it wraps. */
function layout(p: GroundPaving, size: number, seed: number): (x: number, y: number, out: Piece) => void {
  const rnd = randomFrom(seed + 11), corner = Math.min(p.long, p.wide) * (0.04 + 0.3 * p.round);
  if (p.laid === "rows") {
    // Rows that break joint: an even number of them, each with its stones a little longer or shorter than the next.
    const rows = Math.max(2, 2 * Math.round(size / (p.wide + p.joint) / 2)), across = Math.max(2, Math.round(size / (p.long + p.joint))), high = size / rows, long = size / across, at = new Float32Array(rows * across);
    for (let r = 0; r < rows; r++) for (let k = 0; k < across; k++) at[r * across + k] = (k + (r % 2) * 0.5 + (rnd() - 0.5) * 0.5 * p.uneven) * long;
    return (x, y, out) => {
      const r = wrapped(Math.floor(y / high), rows), o = r * across;
      let k = 0, left = 0, right = 0;
      for (k = 0; k < across; k++) { left = at[o + k]; right = k + 1 < across ? at[o + k + 1] : at[o] + size; const X = x < at[o] ? x + size : x; if (X >= left && X < right) { x = X; break; } }
      const a = (right - left - p.joint) / 2;
      out.id = o + k; out.x = x - (left + right) / 2; out.y = y - (Math.floor(y / high) + 0.5) * high; out.off = inside(out.x, out.y, a, (high - p.joint) / 2, corner);
    };
  }
  if (p.laid === "herringbone") {
    // On squares of a brick's width: along a row two squares lie, then two stand; each row one square on.
    const cells = Math.max(4, 4 * Math.round(size / (p.wide + p.joint) / 4)), w = size / cells;
    return (x, y, out) => {
      const i = Math.floor(x / w), j = Math.floor(y / w), k = wrapped(i - j, 4), lies = k < 2, ox = lies && k === 1 ? i - 1 : i, oy = !lies && k === 2 ? j - 1 : j;
      out.id = wrapped(oy, cells) * cells + wrapped(ox, cells); out.x = x - (ox + (lies ? 1 : 0.5)) * w; out.y = y - (oy + (lies ? 0.5 : 1)) * w;
      out.off = inside(out.x, out.y, (lies ? w * 2 : w) / 2 - p.joint / 2, (lies ? w : w * 2) / 2 - p.joint / 2, corner);
    };
  }
  // Fitted: the country between points strewn evenly.
  const cells = Math.max(2, Math.round(size / p.long)), w = size / cells, at = new Float32Array(cells * cells * 2);
  for (let i = 0; i < at.length; i++) at[i] = 0.5 + (rnd() - 0.5) * (0.35 + 0.6 * p.uneven);
  return (x, y, out) => {
    const X = x / w, Y = y / w, ix = Math.floor(X), iy = Math.floor(Y);
    let a = 9, ax = 0, ay = 0, b = 9;
    for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) { const q = wrapped(iy + j, cells) * cells + wrapped(ix + k, cells), dx = ix + k + at[q * 2] - X, dy = iy + j + at[q * 2 + 1] - Y, d = dx * dx + dy * dy; if (d < a) { a = d; ax = dx; ay = dy; out.id = q; } }
    let second = 9;
    for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) {
      const q = wrapped(iy + j, cells) * cells + wrapped(ix + k, cells), dx = ix + k + at[q * 2] - X, dy = iy + j + at[q * 2 + 1] - Y, ex = dx - ax, ey = dy - ay, l = Math.hypot(ex, ey);
      if (l > 1e-5) { const e = ((ax + dx) * 0.5 * ex + (ay + dy) * 0.5 * ey) / l; if (e < b) { second = b; b = e; } else if (e < second) second = e; }
    }
    // (Where two edges meet the corner is worn off.)
    const r = corner / w, both = Math.max(0, r - b + p.joint / 2 / w), too = Math.max(0, r - second + p.joint / 2 / w);
    out.x = -ax * w; out.y = -ay * w; out.off = b * w - p.joint / 2 - (both > 0 && too > 0 ? (Math.hypot(both, too) - Math.max(both, too)) * w : 0);
  };
}

export function pave(field: GroundField, p: GroundPaving, tile: GroundTile | undefined, seed: number): void {
  const { n, size, height, color, rough, lean, kind } = field, m = size / n, what = GROUND_KINDS.indexOf(p.as ?? "stone"), find = layout(p, size, seed), tones = p.tones.map(linearOf), dirt = linearOf(p.dirt ?? "#54483a");
  const wx = noiseField(n, Math.round(size / 0.12), 4, seed + 21, 0.55), wy = noiseField(n, Math.round(size / 0.12), 4, seed + 22, 0.55), chips = noiseField(n, Math.round(size / 0.018), 3, seed + 23, 0.6), sag = noiseField(n, 3, 3, seed + 24), fine = noiseField(n, Math.round(size / 0.006), 3, seed + 25, 0.6), broad = noiseField(n, 4, 4, seed + 26, 0.6);
  const piece: Piece = { id: 0, off: 0, x: 0, y: 0 }, half = Math.min(p.long, p.wide) / 2, edge = Math.max(0.0015, half * (0.07 + 0.9 * p.round)), wobble = (0.001 + half * 0.12) * p.uneven, own = tile ? p.own ?? 0.7 : 0, step = tile ? tile.n / 0.5 : 0;
  // What is each stone's own: its tone, how high it lies, which way it is tipped, how its face is turned.
  const of = (id: number) => { const r = randomFrom(id * 7 + seed * 131 + 3), t = tones[Math.min(tones.length - 1, Math.floor(r() ** 1.2 * tones.length))], u = tones[Math.floor(r() * tones.length)], k = r() * 0.4, l = 1 + (r() - 0.5) * 0.3; return { tone: [0, 1, 2].map((c) => (t[c] + (u[c] - t[c]) * k) * l) as unknown as Rgb, up: (r() - 0.5) * p.uneven * p.deep * 0.35, tx: (r() - 0.5) * p.uneven * 0.09, ty: (r() - 0.5) * p.uneven * 0.09, sx: r() * 997, sy: r() * 997, wear: r() }; };
  const known = new Map<number, ReturnType<typeof of>>();
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    find(wrapped((x + 0.5) * m + wx[i] * wobble, size), wrapped((y + 0.5) * m + wy[i] * wobble, size), piece);
    const off = piece.off - Math.max(0, chips[i]) * p.uneven * Math.min(0.006, half * 0.12);
    height[i] += sag[i] * p.uneven * 0.006;
    if (off <= -m) continue;
    let s = known.get(piece.id);
    if (!s) known.set(piece.id, (s = of(piece.id)));
    const w = clamp01(off / m + 0.5), t = clamp01(off / edge), dome = Math.sqrt(1 - (1 - t) * (1 - t));
    let r = s.tone[0], g = s.tone[1], b = s.tone[2], face = 0;
    if (tile) {
      const u = piece.x * step + s.sx, v = piece.y * step + s.sy, at = wrapped(Math.floor(v), tile.n) * tile.n + wrapped(Math.floor(u), tile.n), li = (0.2126 * tile.rgb[at * 3] + 0.7152 * tile.rgb[at * 3 + 1] + 0.0722 * tile.rgb[at * 3 + 2]) / tile.light;
      r *= 1 + (tile.rgb[at * 3] / tile.mean[0] - 1) * own; g *= 1 + (tile.rgb[at * 3 + 1] / tile.mean[1] - 1) * own; b *= 1 + (tile.rgb[at * 3 + 2] / tile.mean[2] - 1) * own;
      face = (Math.cbrt(li) - 1) * 0.0022 * own; lean[i * 2] += (tile.lean[at * 2] * own - lean[i * 2]) * w; lean[i * 2 + 1] += (tile.lean[at * 2 + 1] * own - lean[i * 2 + 1]) * w;
    } else { lean[i * 2] *= 1 - w; lean[i * 2 + 1] *= 1 - w; }
    // (Trodden smooth and pale on top, dirt on its flanks and in its pits.)
    const k = (1 + speckAt(piece.x * 700 + s.sx, piece.y * 700 + s.sy) * (p.flecks ?? 0.2) * 0.5) * (1 + 0.1 * broad[i] + 0.06 * chips[i]), foul = clamp01(0.75 * (1 - smooth(0, 0.55, t)) + (p.grime ?? 0.25) * smooth(0.1, 0.9, 0.5 + 0.5 * broad[i] - 0.35 * fine[i] - face * 250));
    const z = p.deep * dome + s.up + (piece.x * s.tx + piece.y * s.ty) + face + (fine[i] * 0.0004 + chips[i] * 0.0011 * p.uneven) * dome;
    height[i] += z * w;
    color[i * 3] += ((r + (dirt[0] - r) * foul) * k - color[i * 3]) * w; color[i * 3 + 1] += ((g + (dirt[1] - g) * foul) * k - color[i * 3 + 1]) * w; color[i * 3 + 2] += ((b + (dirt[2] - b) * foul) * k - color[i * 3 + 2]) * w;
    rough[i] += ((p.rough ?? 0.72) + 0.2 * foul - 0.1 * s.wear * t - rough[i]) * w;
    if (w > 0.5) kind[i] = what;
  }
}
