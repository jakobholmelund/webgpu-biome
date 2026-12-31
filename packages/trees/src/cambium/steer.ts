import { hitsObstacle, type WoodIndex, type Point } from "./clearance.ts";
import type { SkyGrid } from "./sky.ts";

export type LateralField = Pick<SkyGrid, "sampleSky" | "hasObstacles" | "obstacleForce"> &
  Partial<Pick<SkyGrid, "obstacleShapes">>;
export interface Neighborhood {
  index: WoodIndex;
  tree: object;
  parent: (slot: number) => number;
  parentOf?: (node: number) => number;
  /** Whether wood leaving a node still shares a fork's swelling with the segment ending in `to`. */
  joined?: (at: number, to: number) => boolean;
}
type Heading = [number, number, number];

/** Evaluate alternative directions against the last light bake and the
 * wood already reserved this flush. Ties keep the earlier, smaller turn. */
export function steer(
  p: Point, heading: Heading, length: number, r0: number, r1: number, phase: number,
  clearance: number, light: number, field: LateralField, parent: number, wood?: Neighborhood,
): { direction: Heading; length: number; score: number } | undefined {
  const blocks = field.obstacleShapes?.filter(o => o.kind === "block") ?? [];
  const margin = length * 0.4;
  const idx = clearance && wood ? wood.index : undefined;
  const nearCount = idx ? idx.queryIds(p[0], p[1], p[2], p[0], p[1], p[2], length + r0 + margin, 0) : 0;
  const nearIds = idx ? idx.hits : undefined;
  const source = wood?.parent(parent);
  const collar = source === undefined ? undefined : wood?.parentOf?.(source);
  const horizontal = Math.hypot(heading[0], heading[2]);
  const x = horizontal > 1e-8 ? -heading[2] / horizontal : 1;
  const z = horizontal > 1e-8 ? heading[0] / horizontal : 0;
  const pad = Math.max(0.08, r0);
  const px = p[0], py = p[1], pz = p[2], margin2 = margin * margin;
  let best: { direction: Heading; length: number; score: number } | undefined;

  function offer(d: Heading, cos: number, run: number): void {
    const ex = px + run * d[0], ey = py + run * d[1], ez = pz + run * d[2];
    let room = 1;
    if (field.hasObstacles) {
      const end: Heading = [ex, ey, ez];
      for (const ob of blocks) {
        if (hitsObstacle(p, end, pad, ob)) return;
        if (hitsObstacle(end, end, pad + margin, ob)) room = Math.min(room, 0.2);
      }
      if (!blocks.length && field.obstacleForce(ex, ey, ez).blocked) return;
    }
    if (idx && nearCount > 0) {
      const wTree = wood!.tree, trees = idx.trees, wTo = idx.to, wFrom = idx.from, wSeg = idx.seg;
      const multi = idx.multiTree, sameSingle = !multi && idx.singleTree === wTree;
      for (let hi = 0; hi < nearCount; hi++) {
        const id = nearIds![hi];
        const sameTree = multi ? trees[id] === wTree : sameSingle;
        const to = wTo[id], from = wFrom[id];
        const joint = sameTree && (to === source || from === source);
        let start = joint ? Math.min(1, 2.3 * (r0 + (to === source ? wSeg[id * 8 + 7] : wSeg[id * 8 + 6])) / run) : 0;
        if (!joint && sameTree && collar !== undefined && collar >= 0 &&
            (to === collar || from === collar || wood?.parentOf?.(from) === collar)) {
          const initial = idx.sepTo(id, px, py, pz, px, py, pz, r0, r0);
          if (initial < 0) {
            if (idx.sepTo(id, px, py, pz, ex, ey, ez, r0, r1) < initial - 1e-9) return;
            start = 0.9;
          }
        }
        const gap = idx.sepToBelow(id, px, py, pz, ex, ey, ez, r0, r1, room * margin2, start);
        if (gap < -1e-10 && start < 1) return;
        if (!joint) room = Math.min(room, Math.max(0, gap) / margin2);
      }
    }
    const exposure = light ? 0.45 * field.sampleSky(ex, ey, ez) + 0.55 * field.sampleSky(px + 2.5 * run * d[0], py + 2.5 * run * d[1], pz + 2.5 * run * d[2]) : 0;
    const score = light * exposure + clearance * 0.23 * room - 0.54 * (1 - cos) - 0.42 * (1 - run / length);
    if (!best || score > best.score + 1e-10) best = { direction: d, length: run, score };
  }

  function ring(angle: number, run: number): void {
    const c = Math.cos(angle), s = Math.sin(angle);
    for (let k = 0; k < 8; k++) {
      const a = phase + k * Math.PI / 4;
      const u = s * Math.cos(a), v = s * Math.sin(a);
      offer([
        c * heading[0] + u * x + v * heading[1] * z,
        c * heading[1] + v * (heading[2] * x - heading[0] * z),
        c * heading[2] + u * z - v * heading[1] * x,
      ], c, run);
    }
  }
  offer(heading, 1, length);
  if (!best || light > 0 || best.score < clearance * 0.23) {
    ring(0.34, length);
    ring(0.71, length);
  }
  // Preserve the original heading when a moderate turn is possible. A hard
  // blockage also permits a shorter flush or a sharp turn around the edge.
  if (clearance > 0 && !best) {
    ring(1.05, length);
    ring(1.36, length);
    offer(heading, 1, length * 0.55);
    ring(0.71, length * 0.55);
  }
  return best;
}
