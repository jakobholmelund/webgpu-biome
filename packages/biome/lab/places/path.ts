/** How far a place is from a line from point to point (m). (Asked for some hundred thousand places while a land is laid out.) */
export function distanceTo(line: readonly (readonly [number, number])[]): (x: number, z: number) => number {
  const legs = Float64Array.from(line.slice(1).flatMap(([bx, bz], i) => { const [ax, az] = line[i], u = bx - ax, v = bz - az; return [ax, az, u, v, u * u + v * v]; }));
  return (x, z) => {
    let least = Infinity;
    for (let k = 0; k < legs.length; k += 5) {
      const dx = x - legs[k], dz = z - legs[k + 1], u = legs[k + 2], v = legs[k + 3], t = (dx * u + dz * v) / legs[k + 4], s = t < 0 ? 0 : t > 1 ? 1 : t, ex = dx - u * s, ez = dz - v * s, d = ex * ex + ez * ez;
      if (d < least) least = d;
    }
    return Math.sqrt(least);
  };
}
