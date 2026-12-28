// Your own things in the grove. The bench by the path is one, made here out of boxes. A model from a file goes in the same
// way: see "Put something of your own in it" in the README.

import * as THREE from "three/webgpu";
import { addToGrove } from "./belongs.ts";
import { CLEARINGS } from "./grove/layout.ts";
import type { Grove } from "./grove/scene.ts";
import type { Post } from "./walk.ts";

/** East and south of the pond's middle (m). */
const BENCH = { x: -4, z: 34.5, yaw: -0.57 };
// Nothing grows and no stone lies here. (This has to be said before the grove is made, so up here and not in `addYours`.)
CLEARINGS.push({ x: BENCH.x, z: BENCH.z, r: 1 });

export async function addYours(grove: Grove): Promise<Yours> {
  addToGrove(grove, bench(), BENCH.x, BENCH.z, { yaw: BENCH.yaw });
  return { posts: [{ x: BENCH.x, z: BENCH.z, r: 0.9 }], update() {} };
}

export interface Yours {
  /** What the walker goes round: x, z, and how wide. */
  posts: Post[];
  /** Before each frame: move what moves. `dt`: seconds since the last frame; `seconds`: since the start. */
  update(dt: number, seconds: number): void;
}

/** Two metres of oak planks on two trestles. */
function bench(): THREE.Object3D {
  const plank = new THREE.MeshStandardMaterial({ color: "#7d6a52", roughness: 0.75 }), leg = new THREE.MeshStandardMaterial({ color: "#54483a", roughness: 0.9 });
  const all = new THREE.Group();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, of: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), of);
    m.position.set(x, y, z);
    all.add(m);
  };
  for (const z of [-0.16, 0, 0.16]) box(1.9, 0.05, 0.145, 0, 0.45, z, plank);
  for (const x of [-0.68, 0.68]) {
    box(0.09, 0.08, 0.46, x, 0.385, 0, leg);
    for (const z of [-0.15, 0.15]) box(0.09, 0.5, 0.09, x, 0.1, z, leg);
  }
  return all;
}
