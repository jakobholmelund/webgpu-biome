import * as THREE from "three/webgpu";
import { MAX_IMPRINTS, type Grass, type TurfImprint } from "../src/index";
import { BALL_RADIUS } from "./ball";

export type ContactAction = "roll" | "step" | "divot" | "clear";

/** A visual stroke across the current lie. The lab has no game simulation. */
export function turfContacts(grass: Grass, ball: THREE.Mesh, place: (x: number, z: number) => void) {
  let marks: TurfImprint[] = [];
  const axis = new THREE.Vector3();
  let roll: { line: TurfImprint; endX: number; endZ: number; dx: number; dz: number; seconds: number } | undefined;
  function finish() {
    if (roll) place(roll.endX, roll.endZ);
    roll = undefined;
    ball.quaternion.identity();
  }
  function clear() {
    finish();
    marks = [];
    grass.setImprints([]);
  }
  function tick(now: number) {
    if (!roll) return;
    const { line, dx, dz, seconds } = roll;
    const t = Math.min(1, Math.max(0, (now - line.at) / seconds));
    const s = t * (2 - t);
    line.dx = dx * s;
    line.dz = dz * s;
    line.duration = t * seconds;
    place(line.x + line.dx, line.z + line.dz);
    ball.quaternion.setFromAxisAngle(axis, Math.hypot(line.dx, line.dz) / BALL_RADIUS);
    grass.setImprints(marks);
    if (t === 1) roll = undefined;
  }
  function act(action: ContactAction, now: number, yaw: number, ahead: number) {
    if (action === "clear") return clear();
    finish();
    const { x, z } = ball.position;
    const right = Math.cos(yaw), back = Math.sin(yaw);
    const add = (side: number, forward: number, width: number, span: number, pressure: number, damage = 0) => {
      marks.push({ x: x + side * right - forward * back, z: z - side * back - forward * right,
        dx: -back * span, dz: -right * span, radius: width, pressure, damage, at: now });
    };
    if (action === "roll") {
      const travel = Math.max(0.068, Math.min(0.9, ahead * 0.53));
      const dx = travel * right, dz = -travel * back;
      const line = { x: x - dx, z: z - dz, dx: 0, dz: 0, at: now, radius: 0.009, pressure: 0.29 };
      axis.set(dz, 0, -dx).normalize();
      roll = { line, endX: x, endZ: z, dx, dz, seconds: 1.4 };
      marks.push(line);
    } else if (action === "step") {
      // Two soles, each with a heel, a narrow arch and a forefoot.
      for (const sign of [-1, 1]) {
        const offset = 0.109 * sign, heel = sign * 0.067 - 0.091;
        add(offset, heel, 0.035, 0.032, 0.96);
        add(offset * 1.07, heel + 0.044, 0.027, 0.071, 0.48);
        add(offset, heel + 0.12, 0.047, 0.06, 0.86);
      }
    } else {
      add(0.069, -0.047, 0.032, 0.103, 1, 1);
      add(0.067, 0.047, 0.033, 0.039, 0.86, 0.45);
    }
    marks = marks.slice(-MAX_IMPRINTS);
    grass.setImprints(marks);
    tick(now);
  }
  return { act, clear, tick, finish };
}
