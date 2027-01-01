// A slow noise for laying out land and wood (-1..1, one bump to a unit), the same on every machine.

const EAST = Array.from({ length: 16 }, (_, i) => Math.cos((i * Math.PI) / 8)), SOUTH = Array.from({ length: 16 }, (_, i) => Math.sin((i * Math.PI) / 8));
/** How much the corner (x, z) has at a place (dx, dz) from it: each corner slopes one of sixteen ways. */
function corner(x: number, z: number, seed: number, dx: number, dz: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const way = (h ^ (h >>> 16)) & 15;
  return EAST[way] * dx + SOUTH[way] * dz;
}
export function gradNoise2(x: number, z: number, seed: number): number {
  const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j, u = a * a * a * (a * (a * 6 - 15) + 10), v = b * b * b * (b * (b * 6 - 15) + 10);
  const near = corner(i, j, seed, a, b), far = corner(i, j + 1, seed, a, b - 1);
  return (near + (corner(i + 1, j, seed, a - 1, b) - near) * u) * (1 - v) * Math.SQRT2 + (far + (corner(i + 1, j + 1, seed, a - 1, b - 1) - far) * u) * v * Math.SQRT2;
}
