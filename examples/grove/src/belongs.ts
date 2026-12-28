// Makes a thing belong in the grove. The grove has no three.js lights: its sun comes through the leaves by way of
// grove/shade.ts, and its haze by way of `grove.air`. Here the materials of any model get that same light. What is in the
// scene throws its own shadow, and the pond mirrors it, with nothing more to do.

import * as THREE from "three/webgpu";
import { Fn, cameraPosition, cameraViewMatrix, dot, float, max, mix, normalMap, normalWorld, normalize, positionWorld, pow, texture, vec2, vec3, vec4, vertexColor } from "three/tsl";
import { heightAt } from "./grove/layout.ts";
import type { Grove } from "./grove/scene.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

/** Puts a thing in the grove at (x, z), on the ground, in the grove's light. */
export function addToGrove(grove: Grove, thing: THREE.Object3D, x: number, z: number, how?: Parameters<typeof putDown>[3]): THREE.Object3D {
  groveMaterial(thing, grove);
  putDown(thing, x, z, how);
  grove.scene.add(thing);
  // (The shadow picture of the whole wood is drawn only now and then: ask for a new one.)
  grove.shade.again();
  return thing;
}

/** What each material has become, for things without and with colours at their corners: many things of one model share one. (Change a material before its first thing is added.) */
const lent = new WeakMap<Grove, [WeakMap<THREE.Material, THREE.Material>, WeakMap<THREE.Material, THREE.Material>]>();

/**
 * Gives every mesh in `thing` a material with the grove's light, made from the one it has: its colour, its pictures of
 * colour, relief, roughness and shine, its vertex colours and cut-outs, and what it gives off itself.
 */
export function groveMaterial(thing: THREE.Object3D, grove: Grove): void {
  let made = lent.get(grove);
  if (!made) lent.set(grove, (made = [new WeakMap(), new WeakMap()]));
  const of = (old: THREE.Material, coloured: boolean) => {
    // (A copy of a thing that is already here has its materials.)
    if (old.userData.inGrove) return old;
    const kept = made[coloured ? 1 : 0];
    let now = kept.get(old);
    if (!now) kept.set(old, (now = lit(old as THREE.MeshStandardMaterial, coloured, grove)));
    return now;
  };
  thing.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const coloured = o.geometry.hasAttribute("color");
    o.material = Array.isArray(o.material) ? o.material.map((m: THREE.Material) => of(m, coloured)) : of(o.material as THREE.Material, coloured);
  });
}

function lit(old: THREE.MeshStandardMaterial, coloured: boolean, { shade, light, air }: Grove): THREE.Material {
  const now = new THREE.MeshBasicNodeMaterial({ fog: false });
  for (const key of ["name", "visible", "side", "transparent", "opacity", "alphaTest", "alphaHash", "blending", "depthTest", "depthWrite", "polygonOffset", "polygonOffsetFactor", "polygonOffsetUnits"] as const) Object.assign(now, { [key]: old[key] });
  Object.assign(now, { alphaMap: old.alphaMap ?? null, flatShading: old.flatShading ?? false });
  now.userData.inGrove = true;
  now.colorNode = Fn(() => {
    const picture = old.map ? texture(old.map) : vec4(1), at = positionWorld, xz = vec2(at.x, at.z), relief = old.normalMap && normalMap(texture(old.normalMap), vec2(old.normalScale.x, old.normalScale.y));
    const n = normalize(relief ? relief.transformDirection(cameraViewMatrix) : normalWorld).toConst() as unknown as Vec3;
    let base = vec3(old.color.r, old.color.g, old.color.b).mul(picture.rgb);
    if (coloured && old.vertexColors) base = base.mul(vertexColor().rgb);
    const rough: Float = max(old.roughnessMap ? texture(old.roughnessMap).g.mul(old.roughness) : float(old.roughness ?? 1), 0.2);
    const metal: Float = old.metalnessMap ? texture(old.metalnessMap).b.mul(old.metalness) : float(old.metalness ?? 0);
    // How much of the sun gets here: past the leaves near by, and past the clouds and the trees far off.
    const facing = max(dot(n, light.toward), 0), sun = vec3(light.sun).mul(shade.onThing(at, n, 12, true)).mul(shade.past(xz)).mul(facing).toConst();
    const sky = vec3(light.shade).mul(n.y.mul(0.35).add(0.65));
    // The sun's shine: small and bright on what is smooth, wide and faint on what is rough.
    const look = normalize(cameraPosition.sub(at)), half = normalize(look.add(light.toward)), tight = float(2).div(pow(rough, 4)).sub(1.9);
    const shine = pow(max(dot(n, half), 0), tight).mul(tight.add(2)).mul(0.125).mul(mix(vec3(0.04), base, metal));
    const seen = base.mul(sun.mul(float(1).sub(metal)).add(sky)).add(sun.mul(shine));
    const glow = vec3(old.emissive?.r ?? 0, old.emissive?.g ?? 0, old.emissive?.b ?? 0).mul(old.emissiveIntensity ?? 1).mul(old.emissiveMap ? texture(old.emissiveMap).rgb : vec3(1));
    return vec4(air(seen.add(glow) as unknown as Vec3, at as unknown as Vec3), picture.a);
  })();
  return now;
}

/** Stands a thing on the ground at (x, z), turned by `yaw`, sunk in by `sink` (m), level or leaning with the slope. */
export function putDown(thing: THREE.Object3D, x: number, z: number, { yaw = 0, sink = 0.02, lean = true }: { yaw?: number; sink?: number; lean?: boolean } = {}): void {
  thing.position.set(x, heightAt(x, z) - sink, z);
  thing.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  if (!lean) return;
  const up = new THREE.Vector3(heightAt(x - 0.4, z) - heightAt(x + 0.4, z), 0.8, heightAt(x, z - 0.4) - heightAt(x, z + 0.4)).normalize();
  thing.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
}
