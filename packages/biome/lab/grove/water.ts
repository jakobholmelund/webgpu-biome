// The pond: the light the water gives back of what stands round it, over what shows through from below. The mirror
// picture is drawn once a frame from under the water, at half the size, without the grass.

import * as THREE from "three/webgpu";
import { Fn, cameraPosition, clamp, dot, exp, float, length, max, mix, normalize, positionWorld, pow, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";

import { rings } from "./life.ts";

type Vec3 = THREE.Node<"vec3">;

export interface PondOptions {
  /** Ground height (r) by place. */
  ground: (xz: THREE.Node<"vec2">) => THREE.Node<"float">;
  /** How much of the sun reaches a place. */
  sunAt: (xz: THREE.Node<"vec2">) => THREE.Node<"float">;
  noise: THREE.Texture;
  sun: THREE.Node<"vec3">;
  time: THREE.Node<"float">;
  air: (col: Vec3, at: Vec3) => Vec3;
  /** Linear colours: over the shallows, over the deep. */
  shallow: readonly [number, number, number]; deep: readonly [number, number, number];
  /** How bright the hour is beside the grove's evening, and the colour of the sun's path on the water. */
  day: Vec3; glint: Vec3;
  width: number; depth: number; x: number; z: number;
  /** The surface counts as a thing in the depth picture, for water that goes deep: the light in the air before it ends there, and not at a bed far below. */
  solid?: boolean;
}

export function createPond(o: PondOptions) {
  const target = new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0, generateMipmaps: false });
  target.texture.name = "grove-mirror";
  const eye = new THREE.PerspectiveCamera();
  const seen = uniform(new THREE.Matrix4());
  const mirror = texture(target.texture);

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: o.solid ?? false, fog: false });
  mat.colorNode = Fn(() => {
    const at = positionWorld, xz = vec2(at.x, at.z);
    const deep = o.ground(xz).negate();
    const away = length(cameraPosition.sub(at));
    // Two trains of long, low ripples, the finer one lost with distance.
    const t = o.time;
    const a = texture(o.noise, vec2(xz.x.mul(0.96).add(xz.y.mul(0.28)).div(9), xz.y.mul(0.96).sub(xz.x.mul(0.28)).div(3.4).add(t.mul(0.021)))).level(clamp(away.div(26), 0, 3));
    const b = texture(o.noise, vec2(xz.x.mul(0.99).sub(xz.y.mul(0.14)).div(4.1).sub(t.mul(0.008)), xz.y.mul(0.99).add(xz.x.mul(0.14)).div(1.5).add(t.mul(0.034)))).level(clamp(away.div(18), 0, 3.4));
    const ring = rings(xz, t);
    const rise = a.r.mul(0.6).add(b.g.mul(0.4)).sub(0.5).add(ring.y.mul(0.5)), side = a.g.sub(0.5).mul(0.6).add(b.r.sub(0.5).mul(0.4)).add(ring.x.mul(0.5));
    const calm = smoothstep(0, 0.5, deep);

    const clip = seen.mul(vec4(at, 1));
    const uv = vec2(clip.x.div(clip.w).mul(0.5).add(0.5), float(0.5).sub(clip.y.div(clip.w).mul(0.5)));
    // (Nearer the eye a ripple moves the picture farther, and far more up and down than across.)
    const reach = smoothstep(0, 1, float(9).div(away.add(5))).mul(0.055).add(0.011).mul(calm);
    const picture = mirror.sample(clamp(uv.add(vec2(side.mul(0.32), rise).mul(reach)), vec2(0.002), vec2(0.998))).rgb;

    const look = normalize(cameraPosition.sub(at));
    const flat = normalize(vec3(side.mul(0.10), 1, rise.mul(0.16)));
    const glance = pow(float(1).sub(clamp(dot(flat, look), 0, 1)), float(5)).mul(0.96).add(0.04);
    const share = clamp(glance, 0, 0.97);
    const sunny = o.sunAt(xz);
    const body = mix(vec3(...o.shallow), vec3(...o.deep), float(1).sub(exp(max(deep, 0).mul(-1.7)))).mul(sunny.mul(0.5).add(0.55)).mul(rise.mul(0.2).add(1)).mul(o.day);
    const half = normalize(o.sun.add(look));
    const spark = pow(max(dot(normalize(vec3(side.mul(0.34), 1, rise.mul(0.6))), half), 0), float(420));
    const col = mix(body, picture, share).add(o.glint.mul(spark).mul(sunny).mul(calm)).toVar();
    // The wet line where the bank goes under.
    const alpha = smoothstep(-0.01, 0.1, deep).mul(mix(float(0.66), float(1), smoothstep(0.05, 0.55, deep)));
    return vec4(o.air(col, at), alpha);
  })();

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.width, o.depth).rotateX(-Math.PI / 2), mat);
  mesh.position.set(o.x, 0, o.z);
  mesh.renderOrder = 5;
  mesh.name = "grove-pond";

  const size = new THREE.Vector2(), ahead = new THREE.Vector3();
  return {
    mesh,
    /** Draw the mirror picture for `camera`, `high` dots high. `draw` renders the scene (without the pond and the grass) for the camera given, into the bound target. */
    reflect(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera, high: number, draw: (eye: THREE.PerspectiveCamera) => void) {
      size.set(Math.floor(high * camera.aspect), Math.floor(high));
      if (size.x < 2 || size.y < 2) return;
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      // The eye turned over the water: as far under it, looking as far up as this one looks down. (No roll, so no flip.)
      eye.copy(camera, false);
      camera.getWorldDirection(ahead);
      eye.position.set(camera.position.x, -camera.position.y, camera.position.z);
      eye.up.set(0, 1, 0);
      eye.lookAt(eye.position.x + ahead.x, eye.position.y - ahead.y, eye.position.z + ahead.z);
      eye.updateMatrixWorld(true);
      seen.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      draw(eye);
      renderer.setRenderTarget(before);
    },
    dispose() { target.dispose(); mesh.geometry.dispose(); mat.dispose(); },
  };
}
export type Pond = ReturnType<typeof createPond>;
