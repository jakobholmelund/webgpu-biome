// Triangles drawn into a picture without a graphics card, seen straight on (no perspective): how a twig's leaves become
// the picture on a card, and a whole tree the picture on its billboard. Plain arithmetic, the same everywhere.

import { type Pixels } from "../mips.ts";
import { byteOf } from "./picture.ts";

export type V3 = [number, number, number];

/** Which way a picture looks: across it, up it, and out of it towards the eye (square to each other). */
export interface View {
  right: V3;
  up: V3;
  out: V3;
}

/** What is drawn. A point is a triangle and the share of its second and third corner. */
export interface Drawing {
  position: Float32Array;
  index: ArrayLike<number>;
  /** Seen from its back too, and then facing the eye as its front does (a leaf). */
  bothSides?: boolean;
  /** Whether there is anything at a point; left out, everywhere. */
  open?(triangle: number, b: number, c: number): boolean;
  /** Its colour there (linear) and which way it faces. */
  shade(triangle: number, b: number, c: number, color: Float64Array, normal: Float64Array): void;
}

/** The rectangle a view of `position` fills: `[left, bottom, right, top]` in metres, along `right` and `up`. */
export function boundsIn(view: View, position: ArrayLike<number>): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i] * view.right[0] + position[i + 1] * view.right[1] + position[i + 2] * view.right[2];
    const y = position[i] * view.up[0] + position[i + 1] * view.up[1] + position[i + 2] * view.up[2];
    x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

/**
 * `drawings` seen from `view`, the rectangle `box` (metres) filling the cell at `x`, `y` of `color` and `normal`, each
 * texel the mean of `fine` by `fine` points. Colour with coverage in alpha; which way it faces in the view's own frame
 * (x across, y up, z out), as a tangent-space normal map has it. Returns the share of the cell that is covered.
 */
export function drawCell(view: View, box: readonly [number, number, number, number], drawings: readonly Drawing[], color: Pixels, normal: Pixels, x: number, y: number, width: number, height: number, fine = 2): number {
  const W = width * fine, H = height * fine;
  // (First which triangle is seen at each point, then the colour of those alone: a crown hides most of itself.)
  const depth = new Float32Array(W * H).fill(-Infinity), seen = new Int32Array(W * H).fill(-1), atB = new Float32Array(W * H), atC = new Float32Array(W * H);
  const sx = W / (box[2] - box[0]), sy = H / (box[3] - box[1]);
  const { right: R, up: U, out: O } = view;
  const first: number[] = [];
  let total = 0;
  for (const drawing of drawings) {
    const { position: p, index } = drawing, T = index.length / 3;
    first.push(total);
    // (The nearest first, so that what lies behind is passed over before its picture is read.)
    const near = new Float32Array(T), order = new Uint32Array(T);
    const zOf = (i: number) => p[i * 3] * O[0] + p[i * 3 + 1] * O[1] + p[i * 3 + 2] * O[2];
    for (let t = 0; t < T; t++) near[t] = Math.max(zOf(index[t * 3]), zOf(index[t * 3 + 1]), zOf(index[t * 3 + 2])), order[t] = t;
    order.sort((a, b) => near[b] - near[a]);
    for (const t of order) {
      const i0 = index[t * 3] * 3, i1 = index[t * 3 + 1] * 3, i2 = index[t * 3 + 2] * 3;
      const x0 = (p[i0] * R[0] + p[i0 + 1] * R[1] + p[i0 + 2] * R[2] - box[0]) * sx, y0 = (box[3] - (p[i0] * U[0] + p[i0 + 1] * U[1] + p[i0 + 2] * U[2])) * sy;
      const x1 = (p[i1] * R[0] + p[i1 + 1] * R[1] + p[i1 + 2] * R[2] - box[0]) * sx, y1 = (box[3] - (p[i1] * U[0] + p[i1 + 1] * U[1] + p[i1 + 2] * U[2])) * sy;
      const x2 = (p[i2] * R[0] + p[i2 + 1] * R[1] + p[i2 + 2] * R[2] - box[0]) * sx, y2 = (box[3] - (p[i2] * U[0] + p[i2 + 1] * U[1] + p[i2 + 2] * U[2])) * sy;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue;
      const z0 = zOf(index[t * 3]), z1 = zOf(index[t * 3 + 1]) - z0, z2 = zOf(index[t * 3 + 2]) - z0;
      // (The two shares, each a plane over the picture: b = bx·x + by·y + b0.)
      const bx = (y2 - y0) / area, by = -(x2 - x0) / area, b0 = -(x0 * bx + y0 * by);
      const cx = -(y1 - y0) / area, cy = (x1 - x0) / area, c0 = -(x0 * cx + y0 * cy);
      const xa = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), xb = Math.min(W - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
      const ya = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), yb = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
      for (let j = ya; j <= yb; j++) {
        // (Where along this row all three shares are over 0.)
        let from = xa, to = xb;
        const rb = by * (j + 0.5) + b0, rc = cy * (j + 0.5) + c0;
        for (let k = 0; k < 3; k++) {
          const m = k === 0 ? bx : k === 1 ? cx : -bx - cx, n = k === 0 ? rb : k === 1 ? rc : 1 - rb - rc;
          if (m > 0) from = Math.max(from, Math.ceil(-n / m - 0.5));
          else if (m < 0) to = Math.min(to, Math.floor(-n / m - 0.5));
          else if (n < 0) to = -1;
        }
        for (let i = from, q = j * W + from; i <= to; i++, q++) {
          const b = bx * (i + 0.5) + rb, c = cx * (i + 0.5) + rc, z = z0 + z1 * b + z2 * c;
          if (z <= depth[q] || (drawing.open && !drawing.open(t, b, c))) continue;
          depth[q] = z, seen[q] = total + t, atB[q] = b, atC[q] = c;
        }
      }
    }
    total += T;
  }
  const rgb = new Float64Array(3), n = new Float64Array(3);
  let covered = 0;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    let count = 0, r = 0, g = 0, b = 0, nx = 0, ny = 0, nz = 0;
    for (let v = j * fine; v < (j + 1) * fine; v++) for (let u = i * fine; u < (i + 1) * fine; u++) {
      const q = v * W + u;
      if (seen[q] < 0) continue;
      let d = drawings.length - 1;
      while (first[d] > seen[q]) d--;
      drawings[d].shade(seen[q] - first[d], atB[q], atC[q], rgb, n);
      const s = drawings[d].bothSides && n[0] * O[0] + n[1] * O[1] + n[2] * O[2] < 0 ? -1 : 1;
      count++;
      r += rgb[0], g += rgb[1], b += rgb[2], nx += n[0] * s, ny += n[1] * s, nz += n[2] * s;
    }
    if (count === 0) continue;
    covered += count;
    const o = ((y + j) * color.width + x + i) * 4;
    color.data[o] = byteOf(r / count), color.data[o + 1] = byteOf(g / count), color.data[o + 2] = byteOf(b / count);
    color.data[o + 3] = Math.max(1, Math.round((255 * count) / (fine * fine)));
    const ax = nx * R[0] + ny * R[1] + nz * R[2], ay = nx * U[0] + ny * U[1] + nz * U[2], az = Math.max(0.12 * count, nx * O[0] + ny * O[1] + nz * O[2]);
    const l = Math.hypot(ax, ay, az) || 1;
    normal.data[o] = Math.round(127.5 * (ax / l) + 127.5), normal.data[o + 1] = Math.round(127.5 * (ay / l) + 127.5), normal.data[o + 2] = Math.round(127.5 * (az / l) + 127.5);
    normal.data[o + 3] = 255;
  }
  return covered / (W * H);
}
