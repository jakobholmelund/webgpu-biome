// The light a tree's own crown leaves its trunk, for the one upright stroke a far trunk is drawn with.
//
// Wood past the near tier reads its tree's box of light at every corner (engine.ts `woodMaterial`). A far trunk's stroke
// has no other wood by it, and what the box says of the trunk is read here, once, and handed over with its corners. Without
// it a spruce's trunk, bare for a metre under a skirt of boughs, stood half as bright again as the trunk it stands for.
//
// With corners at the ground and in the crown only, whatever light lay between them was a straight line from the one to the
// other. But a trunk is in the open up to its crown and in the shade from there on: with the sun behind the eye an oak's
// open trunk grew darker all the way up, to two thirds of what it has close to. So it is drawn in a few lengths, one over
// the other, which meet where the light turns.

import type { CookedCambiumRealData } from "./cooked.ts";
import type { Skeleton } from "./tree.ts";

const CELLS = 16;
const step = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** What reaches a trunk from each of the box's sun directions and from the sky (0 to 1), as the shaders work it out (`ownWoodSun`, `branchSky`). */
function trunkLightAt(real: CookedCambiumRealData, variant: number, at: readonly number[]): number[] {
  const box = real.volBox.subarray(variant * 8, variant * 8 + 8);
  const [width, height] = real.volDims;
  const slot = [Math.floor(variant / real.volPerColumn) * CELLS, 0, (variant % real.volPerColumn) * CELLS];
  const p = at.map((x, i) => (x - box[i]) / Math.max(box[4 + i], 1e-3));
  const inside = box[3] * step(-0.18, 0.04, p[1]) * (1 - step(0.98, 1.18, p[1]))
    * step(-0.22, 0.02, Math.min(p[0], p[2])) * (1 - step(0.98, 1.22, Math.max(p[0], p[2])));
  // (Between the middles of its cells, as the graphics card reads it.)
  const cell = p.map((x) => Math.min(CELLS - 1, Math.max(0, x * CELLS - 0.5)));
  const read = (data: Uint8Array, channel: number): number => {
    let sum = 0;
    for (let corner = 0; corner < 8; corner++) {
      let weight = 1;
      const i = cell.map((x, axis) => {
        const low = Math.min(CELLS - 2, Math.floor(x)), far = (corner >> axis) & 1;
        weight *= far ? x - low : 1 - (x - low);
        return slot[axis] + low + far;
      });
      sum += weight * data[((i[2] * height + i[1]) * width + i[0]) * 4 + channel];
    }
    return sum / 255;
  };
  const depth = read(real.volMeta, 1);
  const own = inside * mix(0.35, 1, step(0.28, 0.82, depth));
  const sun = [0, 1, 2, 3].map((d) => mix(1, Math.min(1, Math.max(0.06, mix(0.06, 1.06, read(real.volSun, d) ** 1.08))), own));
  const sky = mix(0.72, 1, Math.sqrt(read(real.volMeta, 0))) * mix(1, 0.6, step(0.66, 1, depth));
  return [...sun, mix(1, sky, inside)];
}

/** Of a variant's trunk, `radius` thick at its foot, the light at a height (m): four sun directions and the sky, the mean of what its four sides have. */
export function trunkStrokeLight(real: CookedCambiumRealData, variant: number, y: number, radius: number): number[] {
  const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => trunkLightAt(real, variant, [x * radius, y, z * radius]));
  return sides[0].map((_, k) => sides.reduce((sum, side) => sum + side[k] / 4, 0));
}

/** How many lengths a trunk's stroke is drawn in. */
export const STROKE_LENGTHS = 5;
/**
 * The heights (m) the lengths of a trunk's stroke meet at, from the ground to its `top`, under a crown that begins at `base`:
 * the first over its foot, which stands in its own shade; the others close together where the crown's shade comes over it.
 */
export function strokeHeights(base: number, top: number): number[] {
  return [0, Math.min(1.1, base * 0.3), base * 0.6, base * 0.85, base * 1.05, top].map((y) => Math.min(y, top));
}

/**
 * How far a trunk strays from upright over its foot, up to the crown that begins at `base` (m): the most it is off to a side,
 * less its own thickness, as a share of how high it is there. A far tree's card finds its bare trunk by it.
 */
export function trunkStray(wood: Skeleton, base: number): number {
  // (Not a thorn bush's, its stems thinner than a hand and as wide apart as its leaves, which hang before them: they are left to those.)
  let most = 0.1, stout = 0;
  for (let i = 0; i < wood.count; i++) if (wood.order[i] === 0) stout = Math.max(stout, wood.radius[i]);
  if (stout < 0.08) return most;
  for (let i = 0; i < wood.count; i++) {
    if (wood.order[i] !== 0 || wood.y[i] < 0.3 || wood.y[i] > base * 1.2) continue;
    most = Math.max(most, (Math.hypot(wood.x[i], wood.z[i]) - wood.radius[i]) / wood.y[i]);
  }
  return Math.min(most, 1);
}
