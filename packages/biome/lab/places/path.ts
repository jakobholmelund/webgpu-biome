/** Side of the squares that know which legs may be the nearest from in them (m), and how many there are of them each way. */
const CELL = 8, MANY = 64;
/** How far a place is from a line from point to point (m). (Asked for some million places while a land is laid out: each square of the land looks only at the legs that can be the nearest there.) */
export function distanceTo(line: readonly (readonly [number, number])[]): (x: number, z: number) => number {
  const legs = Float64Array.from(line.slice(1).flatMap(([bx, bz], i) => { const [ax, az] = line[i], u = bx - ax, v = bz - az; return [ax, az, u, v, u * u + v * v]; })), squares = new Array<Float64Array | undefined>(MANY * MANY);
  const to = (legs: Float64Array, k: number, x: number, z: number) => { const dx = x - legs[k], dz = z - legs[k + 1], u = legs[k + 2], v = legs[k + 3], t = (dx * u + dz * v) / legs[k + 4], s = t < 0 ? 0 : t > 1 ? 1 : t, ex = dx - u * s, ez = dz - v * s; return ex * ex + ez * ez; };
  const least = (legs: Float64Array, x: number, z: number) => { let d = Infinity; for (let k = 0; k < legs.length; k += 5) { const e = to(legs, k, x, z); if (e < d) d = e; } return Math.sqrt(d); };
  const nearHere = (i: number, j: number) => {
    const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL, reach = least(legs, x, z) + CELL * Math.SQRT2 + 1e-3, few: number[] = [];
    for (let k = 0; k < legs.length; k += 5) if (!(Math.sqrt(to(legs, k, x, z)) > reach)) few.push(...legs.subarray(k, k + 5));
    return Float64Array.from(few);
  };
  return (x, z) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), a = i + MANY / 2, b = j + MANY / 2;
    if (!(a >= 0 && b >= 0 && a < MANY && b < MANY)) return least(legs, x, z);
    return least((squares[a * MANY + b] ??= nearHere(i, j)), x, z);
  };
}
