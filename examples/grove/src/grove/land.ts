// The ground's mesh out of its grid of heights: large triangles where it lies even, small ones where it bends, none
// farther from the grid than asked. (Right triangles halved at their long side, as Evans, Kirkpatrick & Townsend's
// "Right-triangulated irregular networks", 2001: neighbours are halved together, so that no crack opens.)
//
// Plain arithmetic, no three: the tests read it as it is.

/**
 * The triangles over a square grid of `n` × `n` heights (n = 2^k + 1), by the numbers of their corners in the grid (row by
 * row), seen from above. `off`: how far (m) the mesh may be from the grid at a corner of it (x, z, counted in cells).
 */
export function evenMesh(heights: ArrayLike<number>, n: number, off: (i: number, j: number) => number): { corners: Uint32Array; triangles: Uint32Array } {
  const tile = n - 1;
  if (tile < 1 || (tile & (tile - 1)) !== 0) throw new Error(`a grid of 2^k + 1 a side, not ${n}`);
  // How much too far each corner of the grid lies from the long side it halves, as a share of what it may: with its children's.
  const worst = new Float32Array(n * n);
  const halve = (visit: (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => void) => {
    // (From the smallest triangles up: each by its number in the tree of halvings, its corners found on the way down.)
    const most = tile * tile * 2 - 2, small = most - tile * tile;
    for (let i = most - 1; i >= 0; i--) {
      let id = i + 2, ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0;
      if (id & 1) bx = by = cx = tile; else ax = ay = cy = tile;
      while ((id >>= 1) > 1) {
        const mx = (ax + bx) >> 1, my = (ay + by) >> 1;
        if (id & 1) { bx = ax; by = ay; ax = cx; ay = cy; } else { ax = bx; ay = by; bx = cx; by = cy; }
        cx = mx; cy = my;
      }
      visit(ax, ay, bx, by, i < small ? cx : -1, cy);
    }
  };
  halve((ax, ay, bx, by, cx, cy) => {
    const mx = (ax + bx) >> 1, my = (ay + by) >> 1, m = my * n + mx;
    worst[m] = Math.max(worst[m], Math.abs((heights[ay * n + ax] + heights[by * n + bx]) / 2 - heights[m]) / off(mx, my));
    if (cx >= 0) worst[m] = Math.max(worst[m], worst[((ay + cy) >> 1) * n + ((ax + cx) >> 1)], worst[((by + cy) >> 1) * n + ((bx + cx) >> 1)]);
  });
  const number = new Uint32Array(n * n), corners: number[] = [], triangles: number[] = [];
  const corner = (x: number, y: number) => { const k = y * n + x; if (!number[k]) { corners.push(k); number[k] = corners.length; } return number[k] - 1; };
  const lay = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const mx = (ax + bx) >> 1, my = (ay + by) >> 1;
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && worst[my * n + mx] > 1) { lay(cx, cy, ax, ay, mx, my); lay(bx, by, cx, cy, mx, my); } else triangles.push(corner(ax, ay), corner(bx, by), corner(cx, cy));
  };
  lay(0, 0, tile, tile, tile, 0);
  lay(tile, tile, 0, 0, 0, tile);
  return { corners: Uint32Array.from(corners), triangles: Uint32Array.from(triangles) };
}
