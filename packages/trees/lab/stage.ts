// What the lab and the gallery set their trees in: the sun at an hour, the light's colours for it, a sky
// and a plain lit ground. One place, so a tree in the gallery is lit as it is in the lab.

import * as THREE from "three/webgpu";
import { cameraPosition, dot, float, floor, fract, length, max, mix, normalWorld, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, uniform, vec2, vec3 } from "three/tsl";
import { type Trees } from "../src/index";

/** The sky's colour at the horizon, for the scene's background and fog. */
export const SKY = "#c9d8e3";

/** Where the sun is at an hour of a summer's day at 50 degrees north (a direction towards it). */
export function sunAt(hour: number): THREE.Vector3 {
  const decl = THREE.MathUtils.degToRad(20);
  const lat = THREE.MathUtils.degToRad(50);
  const ha = THREE.MathUtils.degToRad((hour - 12) * 15);
  const up = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const east = -Math.cos(decl) * Math.sin(ha);
  const north = Math.cos(lat) * Math.sin(decl) - Math.sin(lat) * Math.cos(decl) * Math.cos(ha);
  return new THREE.Vector3(east, up, -north).normalize();
}

/**
 * The light's colours for a sun at this height, as the grass lab has them: white and high at noon, warmer
 * and lower at either end of the day. A sun above about 32 degrees gives a clear morning's light.
 */
export function tintsFor(sun: THREE.Vector3, sunTint: THREE.Vector3, shadeTint: THREE.Vector3) {
  const elevation = THREE.MathUtils.radToDeg(Math.asin(Math.min(1, Math.max(-1, sun.y))));
  const low = 1 - Math.min(1, Math.max(0, (elevation - 5) / 27));
  const s = low * low * (3 - 2 * low);
  sunTint.set(1.14 + 0.2 * s, 1.04 - 0.12 * s, 0.86 - 0.3 * s);
  shadeTint.set(0.6 - 0.08 * s, 0.7 - 0.1 * s, 0.88 - 0.04 * s);
}

/** The sky: pale at the horizon, bluer overhead. */
export function makeSky(): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  const up = normalize(positionGeometry);
  mat.colorNode = mix(vec3(0.79, 0.85, 0.89), vec3(0.37, 0.58, 0.81), pow(smoothstep(float(0), float(0.75), up.y), float(0.6)));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), mat);
  sky.renderOrder = -1;
  return sky;
}

type Vec2Node = THREE.Node<"vec2">;
type Vec3Node = THREE.Node<"vec3">;

/** Smooth 2D hash value noise (`0..1`, `0` texture bindings) for distance-attenuated meadow turf variation. */
function hash21(p: Vec2Node) {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
}

function vnoise2(p: Vec2Node) {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(vec2(3, 3).sub(f.mul(2)));
  const a = hash21(i);
  const b = hash21(i.add(vec2(1, 0)));
  const c = hash21(i.add(vec2(0, 1)));
  const d = hash21(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * The ground: flat or terrain-displaced meadow turf (rock scree on steep slopes), lit by the same sun and in the
 * same light's colours as the leaves, and in the trees' shade where they cast it (`sunAt`), plus optional
 * physically based aerial perspective (`air`). `materialFor` remakes the material when trees or air change.
 */
export function makeGround() {
  const uSun = uniform(new THREE.Vector3(0, 1, 0));
  const uSunTint = uniform(new THREE.Vector3(1.14, 1.04, 0.86));
  const uShadeTint = uniform(new THREE.Vector3(0.6, 0.7, 0.88));
  const materialFor = (t: Trees | readonly Trees[] | null, air?: (colour: Vec3Node, at: Vec3Node) => Vec3Node) => {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: !air });
    const baseN = normalize(normalWorld);
    const xz = positionWorld.xz;
    const microFade = float(1).sub(smoothstep(float(8), float(32), length(positionWorld.sub(cameraPosition))));
    const turfMacro = vnoise2(xz.mul(0.14));
    const turfPatch = vnoise2(xz.mul(0.65).add(vec2(7.3, 13.1)));
    const turfBlade = vnoise2(xz.mul(7.5).add(vec2(23.4, 5.7)));
    const eps = float(0.08);
    const bladeDx = vnoise2(xz.add(vec2(eps, 0)).mul(7.5).add(vec2(23.4, 5.7))).sub(turfBlade);
    const bladeDz = vnoise2(xz.add(vec2(0, eps)).mul(7.5).add(vec2(23.4, 5.7))).sub(turfBlade);
    const flatWeight = smoothstep(float(0.76), float(0.95), baseN.y);
    const n = normalize(baseN.add(vec3(bladeDx.negate(), float(0), bladeDz.negate()).mul(0.85).mul(microFade).mul(flatWeight)));
    const lit = max(dot(n, uSun), float(0));
    const treeList: readonly Trees[] = Array.isArray(t) ? t : t ? [t] : [];
    let sunLeft: THREE.Node<"float"> = float(1);
    for (const item of treeList) sunLeft = sunLeft.mul(item.sunAt(xz));
    const steep = float(1).sub(smoothstep(float(0.76), float(0.9), baseN.y));
    const greenMix = mix(vec3(0.12, 0.21, 0.065), vec3(0.19, 0.28, 0.105), turfMacro.mul(0.55).add(turfPatch.mul(0.45)));
    const thatchAmt = smoothstep(float(0.52), float(0.88), turfPatch).mul(0.28).add(turfBlade.sub(0.5).mul(0.14).mul(microFade));
    const grassAlbedo = mix(greenMix, vec3(0.24, 0.23, 0.12), thatchAmt.clamp(0, 0.45));
    const albedo = mix(grassAlbedo, vec3(0.27, 0.25, 0.22), steep);
    const skyFill = uShadeTint.mul(mix(float(0.24), float(0.64), smoothstep(float(0), float(0.85), sunLeft)));
    const sunDirect = uSunTint.mul(pow(lit, float(0.76)).mul(1.42)).mul(pow(sunLeft, float(1.22)));
    const shaded = albedo.mul(0.82).mul(skyFill.add(sunDirect));
    mat.colorNode = air ? air(shaded, positionWorld) : shaded;
    return mat;
  };
  const flatGeom = new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2);
  let customGeom: THREE.BufferGeometry | null = null;
  const mesh = new THREE.Mesh(flatGeom, materialFor(null));
  const setTerrain = (heightAt: ((x: number, z: number) => number) | null, side = 1600) => {
    if (!heightAt) {
      if (mesh.geometry !== flatGeom) {
        mesh.geometry = flatGeom;
        customGeom?.dispose();
        customGeom = null;
      }
      return;
    }
    const geom = new THREE.PlaneGeometry(side + 400, side + 400, 192, 192).rotateX(-Math.PI / 2);
    const pos = geom.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    mesh.geometry = geom;
    customGeom?.dispose();
    customGeom = geom;
  };
  const makeObstacleMaterial = () => {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: true });
    const n = normalize(normalWorld);
    const grain = vnoise2(positionWorld.xz.mul(0.8).add(vec2(positionWorld.y.mul(0.35), float(0))));
    const albedo = mix(vec3(0.30, 0.31, 0.29), vec3(0.44, 0.45, 0.42), grain);
    const ndl = max(dot(n, uSun), float(0));
    const hemi = mix(float(0.38), float(0.85), n.y.mul(0.5).add(0.5));
    mat.colorNode = albedo.mul(uShadeTint.mul(hemi).add(uSunTint.mul(pow(ndl, float(0.85)).mul(1.1))));
    return mat;
  };
  return { mesh, uSun, uSunTint, uShadeTint, materialFor, setTerrain, makeObstacleMaterial };
}

/**
 * The sun at an hour, but standing to the left of an eye that looks along -z (as every gallery view does):
 * the reference pictures' clear morning with a low sun from the left. The morning's sun mirrored east to
 * west, so it is as high and as far round as at that hour.
 */
export function sunFromLeft(hour: number): THREE.Vector3 {
  const s = sunAt(hour);
  s.x = -Math.abs(s.x);
  return s;
}
