// The walker: looks round with the mouse, walks with W A S D or the arrows (Shift runs), and goes round trunks, stones
// and the pond. Put your own camera or character in its place, and keep what `update` does at the end: set the camera.

import * as THREE from "three/webgpu";
import type { ScannedCollider } from "webgpu-rocks/scanned";
import { type Placed, SHAPES, SIDE, heightAt, shore } from "./grove/layout.ts";

/** From (x, z), toward (x, z), degrees up. */
export type View = readonly [number, number, number, number, number];
/** Something round to go round (m). */
export interface Post { x: number; z: number; r: number }

const EYE = 1.68, WALK = 2.4, RUN = 6;

export interface WalkOptions {
  trees: readonly Placed[];
  stones: ScannedCollider;
  posts: readonly Post[];
  views: readonly View[];
  /** Told when the camera has jumped, so that the picture does not go on from the last one. */
  jumped(): void;
}

export function createWalk(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera, o: WalkOptions) {
  const at = new THREE.Vector2(), step = new THREE.Vector2(), want = new THREE.Vector2(), keys = new Set<string>();
  const trunks: Post[] = o.trees.map((t) => ({ x: t.x, z: t.z, r: SHAPES[t.shape].trunkRadius * t.scale + 0.35 }));
  let yaw = 0, pitch = 0, ground = 0;

  /** Dry land, short of the wood's far edge. (Or no farther into the water than now: a block at the shore may push a walker in, and they must get out.) */
  const allowed = (x: number, z: number) => (shore(x, z) > 1.03 || shore(x, z) >= shore(at.x, at.y)) && Math.max(Math.abs(x), Math.abs(z)) < SIDE / 2 - 40;
  const stand = ([x, z, tx, tz, up]: View) => {
    at.set(x, z);
    step.set(0, 0);
    yaw = Math.atan2(x - tx, z - tz);
    pitch = THREE.MathUtils.degToRad(up);
    ground = heightAt(x, z);
    o.jumped();
  };

  addEventListener("keydown", (e) => {
    // (A key let go while Cmd is down is never told of on a Mac.)
    if (e.metaKey) keys.clear();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // (What is typed into a text field does not walk, nor do the keys that move a slider.)
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("textarea, select, input:not([type=range])"))) return;
    if (e.target instanceof HTMLInputElement && /^Arrow|^Page|^Home|^End/.test(e.code)) return;
    keys.add(e.code);
    const view = /^Digit\d$/.test(e.code) ? o.views[Number(e.code[5]) - 1] : undefined;
    if (view) stand(view);
    if (e.code.startsWith("Arrow")) e.preventDefault();
  });
  addEventListener("keyup", (e) => keys.delete(e.code));
  addEventListener("blur", () => keys.clear());
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  canvas.addEventListener("pointermove", (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    yaw += e.movementX * 0.0026;
    pitch = Math.min(1.3, Math.max(-1.2, pitch + e.movementY * 0.0026));
  });

  const on = (...codes: string[]) => (codes.some((k) => keys.has(k)) ? 1 : 0);
  return {
    /** Where the walker stands: x is x, y is z. */
    at,
    stand,
    update(dt: number) {
      const ahead = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown"), side = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft");
      const pace = on("ShiftLeft", "ShiftRight") ? RUN : WALK, n = Math.hypot(ahead, side) || 1;
      want.set(-Math.sin(yaw) * ahead + Math.cos(yaw) * side, -Math.cos(yaw) * ahead - Math.sin(yaw) * side).multiplyScalar(pace / n);
      step.lerp(want, 1 - Math.exp(-9 * dt));
      // (Along the shore a step keeps the part of it that stays on land.)
      const x = at.x + step.x * dt, z = at.y + step.y * dt;
      if (allowed(x, z)) at.set(x, z); else if (allowed(x, at.y)) at.x = x; else if (allowed(at.x, z)) at.y = z;
      for (const list of [trunks, o.posts]) for (const p of list) {
        const d = Math.hypot(at.x - p.x, at.y - p.z);
        if (d < p.r && d > 1e-4) at.set(p.x + ((at.x - p.x) / d) * p.r, p.z + ((at.y - p.z) / d) * p.r);
      }
      // (Round a boulder, over what is no higher than a step.)
      at.fromArray(o.stones.push(at.x, at.y, 0.3, heightAt(at.x, at.y), 0.35));
      const y = heightAt(at.x, at.y);
      ground += (y - ground) * (1 - Math.exp(-12 * dt));
      camera.position.set(at.x, ground + EYE, at.y);
      camera.rotation.set(pitch, yaw, 0, "YXZ");
      camera.updateMatrixWorld();
    },
  };
}
