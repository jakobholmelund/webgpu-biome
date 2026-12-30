// What the storms leave of the sun beyond the map of the clouds' shadow, which ends 24 km from the eye: under the tower next to nothing, under
// the anvil a part. For the far land of the background and for what stands in the scene.

import * as THREE from "three/webgpu";
import { clamp, dot, float, length, max, renderGroup, select, smoothstep, uniform, vec2 } from "three/tsl";
import { FACES_AT } from "../forms/solids.ts";

type Num = THREE.Node<"float">;

export function createStormShade() {
  const two = (x: number) => uniform(new THREE.Vector2(x, 0)).setGroup(renderGroup), many = uniform(0).setGroup(renderGroup);
  const places = [0, 1, 2, 3].map(() => uniform(new THREE.Vector4(0, 0, 1, 0)).setGroup(renderGroup)), anvils = [0, 1, 2, 3].map(() => uniform(new THREE.Vector2(11500, 6500)).setGroup(renderGroup)), windTo = two(1), toStorm = two(0);
  const one = (at: THREE.Node<"vec2">, s: THREE.Node<"vec4">, anvil: THREE.Node<"vec2">) => {
    const o = at.sub(s.xy), along = dot(o, windTo) as unknown as Num, aside = dot(o, vec2(windTo.y.negate(), windTo.x)) as unknown as Num, size = max(s.z, 0.01);
    // (The oval that the anvil's rim keeps to, about its middle, which lies before the wind, and the trunk.)
    const oval = length(vec2(along.div(size).sub(anvil.y.mul(0.6)).div(anvil.x.add(anvil.y.mul(0.4)).mul(1.08)), aside.div(size).div(anvil.x.mul(1.03))));
    const plate = smoothstep(1.05, 0.75, oval).mul(s.w).mul(float(0.72).sub(clamp(along.div(size).div(anvil.x.add(anvil.y)), 0, 1).mul(0.35)));
    const tower = smoothstep(5600, 3000, length(o).div(size)).mul(s.w).mul(0.92);
    return float(1).sub(max(tower, plate));
  };
  return {
    /** 1: all of the sun. xz: a place on the land, as the camera's. */
    at(xz: THREE.Node<"vec2">): Num {
      const at = xz.add(toStorm) as unknown as THREE.Node<"vec2">;
      return select(many.greaterThan(0), one(at, places[0], anvils[0]).mul(one(at, places[1], anvils[1])).mul(one(at, places[2], anvils[2])).mul(one(at, places[3], anvils[3])), float(1)) as unknown as Num;
    },
    /** storms: their numbers as the shaders have them, from `STORMS` on (solids.ts). */
    update(storms: Float32Array, sun: readonly [number, number, number]) {
      many.value = storms[2];
      windTo.value.set(storms[4], storms[5]);
      places.forEach((p, i) => {
        const at = 8 + i * 4, grown = Math.min(Math.max((storms[at + 3] - 0.45) / 0.55, 0), 1);
        const face = FACES_AT - 104 + i * 4;
        anvils[i].value.set(Math.abs(storms[face + 2]) || 11500, storms[face + 3]);
        p.value.set(storms[at], storms[at + 1], storms[at + 2], i < many.value ? grown * grown * (3 - 2 * grown) : 0);
      });
      toStorm.value.set(sun[0], sun[2]).multiplyScalar(9000 / Math.max(sun[1], 0.115));
    },
  };
}
