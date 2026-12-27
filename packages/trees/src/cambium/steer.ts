import { hitsObstacle, separation, type WoodIndex, type Point } from "./clearance.ts";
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
const offset = (p: Point, d: Point, length: number): Heading =>
  [p[0] + length * d[0], p[1] + length * d[1], p[2] + length * d[2]];

/** Evaluate alternative directions against the last light bake and the
 * wood already reserved this flush. Ties keep the earlier, smaller turn. */
export function steer(
  p: Point, heading: Heading, length: number, r0: number, r1: number, phase: number,
  clearance: number, light: number, field: LateralField, parent: number, wood?: Neighborhood,
): { direction: Heading; length: number; score: number } | undefined {
  const blocks = field.obstacleShapes?.filter(o => o.kind === "block") ?? [];
  const margin = length * 0.4;
  const near = clearance && wood ? wood.index.near(p, p, length + r0 + margin, 0) : [];
  const source = wood?.parent(parent);
  const collar = source === undefined ? undefined : wood?.parentOf?.(source);
  const horizontal = Math.hypot(heading[0], heading[2]);
  const x = horizontal > 1e-8 ? -heading[2] / horizontal : 1;
  const z = horizontal > 1e-8 ? heading[0] / horizontal : 0;
  const pad = Math.max(0.08, r0);
  let best: { direction: Heading; length: number; score: number } | undefined;

  function offer(d: Heading, cos: number, run: number): void {
    const end = offset(p, d, run);
    let room = 1;
    if (field.hasObstacles) {
      for (const ob of blocks) {
        if (hitsObstacle(p, end, pad, ob)) return;
        if (hitsObstacle(end, end, pad + margin, ob)) room = Math.min(room, 0.2);
      }
      if (!blocks.length && field.obstacleForce(...end).blocked) return;
    }
    for (const s of near) {
      const joint = s.tree === wood!.tree && (s.to === source || s.from === source);
      // Only the part that merges into a shared collar may overlap.
      let start = joint ? Math.min(1, 2.3 * (r0 + (s.to === source ? s.r1 : s.r0)) / run) : 0;
      // A thick supporting axis can enclose the first internode of its
      // lateral. Permit departure through that existing union only when
      // the shoot moves outwards and is fully clear by the end of the step.
      if (!joint && s.tree === wood!.tree && collar !== undefined && collar >= 0 &&
          (s.to === collar || s.from === collar || wood?.parentOf?.(s.from) === collar)) {
        const initial = separation(p, p, r0, r0, s);
        if (initial < 0) {
          if (separation(p, end, r0, r1, s) < initial - 1e-9) return;
          start = 0.9;
        }
      }
      const gap = separation(p, end, r0, r1, s, start);
      if (gap < -1e-10 && start < 1) return;
      if (!joint) room = Math.min(room, Math.max(0, gap) / (margin * margin));
    }
    const exposure = light ? 0.45 * field.sampleSky(...end) + 0.55 * field.sampleSky(...offset(p, d, 2.5 * run)) : 0;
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
