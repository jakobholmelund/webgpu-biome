// Each dispatch row covers a square of world cells. Keep the original
// cell numbers so the rank, placement and vertex passes agree exactly.
export const TILE = 32;

type HalfPlane = { x: number; z: number; offset: number };
type ClipPlane = HalfPlane & { y: number };

/** Project the shader's padded clip inequalities onto XZ. Pair planes
 * whose Y coefficients have opposite signs, eliminating height. A tile
 * outside any resulting half-plane cannot contain a visible root at
 * ANY elevation. Looking straight down can leave no useful planes. */
export function groundPlanes(m: ArrayLike<number>, padX: number, padY: number, radius: number): HalfPlane[] {
  const side = (i: number, sign: number, pad: number): ClipPlane => ({
    x: m[3] + sign * m[i], y: m[7] + sign * m[i + 4], z: m[11] + sign * m[i + 8],
    offset: m[15] + sign * m[i + 12] + radius * pad,
  });
  const clip = [side(0, 1, padX), side(0, -1, padX), side(1, 1, padY), side(1, -1, padY), side(0, 0, 1)];
  const result: HalfPlane[] = [];
  for (const a of clip) {
    if (a.y === 0) result.push(a);
    if (a.y <= 0) continue;
    for (const b of clip) if (b.y < 0) result.push({
      x: a.y * b.x - b.y * a.x, z: a.y * b.z - b.y * a.z, offset: a.y * b.offset - b.y * a.offset,
    });
  }
  return result;
}

export interface TileView {
  planes: HalfPlane[];
  eyeX: number; eyeZ: number;
  centerX: number; centerZ: number; reach: number;
}

/** Return the next free dispatch row. Each row holds the layer index,
 * first cell, valid columns and valid rows. The last tile can be partial. */
export function appendTiles(
  runs: { set(layer: number, start: number, width: number, height: number): unknown }[],
  next: number, layer: number, count: number, spacing: number, focusX: number, focusZ: number, view: TileView,
): number {
  const { planes, eyeX, eyeZ, centerX, centerZ, reach } = view;
  const s = Math.fround(spacing);
  // Match the shader's snapped origin. Pad by a cell for devices rounding
  // division differently at the lattice boundary and by a float error margin.
  const origin = (v: number) => (Math.floor(Math.fround(Math.fround(v) / s)) - count * 0.5) * s;
  const x0 = origin(focusX), z0 = origin(focusZ);
  const pad = s + 0.002 + 2e-6 * (Math.abs(x0) + Math.abs(z0) + count * s);
  for (let j = 0; j < count; j += TILE) {
    const h = Math.min(TILE, count - j);
    const z = z0 + (j + h * 0.5) * s;
    const dz = h * 0.5 * s + pad;
    tiles: for (let i = 0; i < count; i += TILE) {
      const w = Math.min(TILE, count - i);
      const x = x0 + (i + w * 0.5) * s;
      const dx = w * 0.5 * s + pad;
      const rx = Math.max(0, Math.abs(x - centerX) - dx);
      const rz = Math.max(0, Math.abs(z - centerZ) - dz);
      if (rx * rx + rz * rz > reach * reach) continue;
      // Keep the same near-camera exemption as the first GPU frustum test.
      if (Math.abs(x - eyeX) > dx + 0.5 || Math.abs(z - eyeZ) > dz + 0.5) {
        for (const p of planes) {
          if (p.x * x + p.z * z + p.offset + Math.abs(p.x) * dx + Math.abs(p.z) * dz < 0) continue tiles;
        }
      }
      runs[next++].set(layer, j * count + i, w, h);
    }
  }
  return next;
}
