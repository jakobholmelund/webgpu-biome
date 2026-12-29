import type { Skeleton } from "../tree.ts";

/**
 * How long wood is for its thickness, and how thick a twig's end may be (m). Elastic similarity (McMahon, "Size and
 * Shape in Biology", Science 179, 1973, eq. 2 and 3; McMahon & Kronauer 1976 measured it on branches): the length of
 * wood beyond a section goes as that section's diameter to the 2/3 power, reach = `SLENDER_REACH` * diameter^(2/3).
 * The power is theirs. The constants are not: McMahon's trunks stand at 23.6 (a quarter of the buckling height, 94.5,
 * with his green wood), which thinned the main limbs here; 17 was chosen blind against 13 and against none.
 * `SLENDER_REACH_PLANNED` is for the scaffold plan's limbs (not its side shoots), whose forks are counted as arms of 0.0029
 * of the tree's height in radius with 1.5 m of wood beyond them (tools/boughs.mjs): 7 is the most that keeps every such arm
 * of an 18 m tree.
 */
const SLENDER_REACH = 17;
const SLENDER_REACH_PLANNED = 7;
const SLENDER_TIP = 0.002;

/** The most the radius of wood may be (m) with so much of it beyond, to a tip so thick. */
export const slenderMost = (reach: number, tip: number, planned: boolean): number =>
  Math.max(SLENDER_TIP, tip) + 0.5 * (reach / (planned ? SLENDER_REACH_PLANNED : SLENDER_REACH)) ** 1.5;

/**
 * No wood thicker than its reach allows. A run of wood is thinned evenly along its length (`taperRuns`), and the last
 * metre of one in five branches came out three to six times too thick for what it still had to carry: 3 cm of wood two
 * steps from a twig's end, a blunt stub among the leaves. Wood beyond a section, to its farthest tip, sets the most
 * that section may be: the limbs the scaffold plan placed are held to a stouter measure than what grew on them.
 */
export function slenderEnds(sk: Skeleton, planned: (i: number) => boolean): void {
  const { count, parent, radius, order, x, y, z } = sk;
  // How far it is to each section's farthest tip, and how thick that tip grew: a shoot that carries a cluster of
  // leaves ends as thick as the spray that sits on it, and the rule sizes the wood behind it, not the end itself.
  const reach = new Float64Array(count), tip = Float32Array.from(radius);
  for (let i = count - 1; i >= 1; i--) {
    const p = parent[i];
    if (p < 0) continue;
    const far = reach[i] + Math.hypot(x[i] - x[p], y[i] - y[p], z[i] - z[p]);
    if (far > reach[p]) [reach[p], tip[p]] = [far, tip[i]];
  }
  for (let i = 1; i < count; i++) {
    if (order[i] > 0) radius[i] = Math.min(radius[i], slenderMost(reach[i], tip[i], planned(i)));
  }
}
