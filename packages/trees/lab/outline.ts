// Match tools/outline.mjs: independent left/right extremes in 24 foot-to-tip bands,
// expressed as fractions of tree height. The gallery draws only the tree on magenta.
export function measureGalleryOutline({ width, height, data }: { width: number; height: number; data: ArrayLike<number> }): number[] | null {
  const left = new Int32Array(height).fill(width);
  const right = new Int32Array(height).fill(-1);
  let top = height;
  let foot = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Allow for antialiasing and colour management on the clear colour.
      if (Math.max(Math.abs(data[i] - data[0]), Math.abs(data[i + 1] - data[1]), Math.abs(data[i + 2] - data[2])) < 48) continue;
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) return null;
      left[y] = Math.min(left[y], x);
      right[y] = x;
      top = Math.min(top, y);
      foot = y;
    }
  }
  const h = foot - top;
  if (h < 24) return null;
  const axis = (left[foot] + right[foot]) / 2;
  return Array.from({ length: 24 }, (_, b) => {
    const hi = Math.round(foot - b * h / 24);
    const lo = Math.round(foot - (b + 1) * h / 24);
    let l = 0, r = 0;
    for (let y = lo; y < hi; y++) {
      if (right[y] < left[y]) continue;
      l = Math.max(l, axis - left[y]);
      r = Math.max(r, right[y] - axis);
    }
    return (l + r) / (2 * h);
  });
}
