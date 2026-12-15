import * as THREE from "three/webgpu";
import { cameraPosition, cos, dot, float, floor, fract, length, max, mix, normalWorld, normalize, positionWorld, pow, sin, smoothstep, uniform, uv, vec2, vec3, vec4 } from "three/tsl";

export const BALL_RADIUS = 0.021335;

/** The sphere is still exact for the lie solver. Only perturb the lighting
 * normal, in staggered rings with fewer dimples towards the poles. */
export function ballMaterial(sun: THREE.Node<"vec3">, skyFill: THREE.Node<"float">) {
  const material = new THREE.MeshBasicNodeMaterial();
  const n = normalWorld;
  const band = uv().y.mul(17);
  const latitude = floor(band).add(0.5).div(17).sub(0.5).mul(Math.PI);
  const count = floor(cos(latitude).mul(31).add(0.5));
  const centre = fract(vec2(uv().x.mul(count).add(floor(band).mul(0.5)), band)).sub(0.5);
  const az = uv().x.mul(Math.PI * 2);
  const east = vec3(sin(az), 0, cos(az));
  const north = vec3(cos(az).mul(n.y), length(n.xz), sin(az).mul(n.y).negate());
  const eye = cameraPosition.sub(positionWorld);
  const visible = float(1).sub(smoothstep(float(0.4), float(1.5), length(eye)));
  const bowl = float(1).sub(smoothstep(float(0.29), float(0.45), length(centre))).mul(visible);
  const face = normalize(n.sub(east.mul(centre.x).add(north.mul(centre.y)).mul(bowl.mul(0.86))));
  const shine = pow(max(dot(face, normalize(sun.add(normalize(eye)))), float(0)), float(96));
  const sky = mix(vec3(0.16, 0.21, 0.1), vec3(0.55, 0.65, 0.8), face.y.mul(0.5).add(0.5));
  const direct = max(dot(face, sun).add(0.08), float(0));
  const bounce = smoothstep(float(-1), float(-0.32), n.y).mul(0.73).add(0.27);
  const light = sky.mul(skyFill).add(vec3(0.85, 0.77, 0.64).mul(direct)).add(shine.mul(0.36));
  material.colorNode = vec4(light.mul(bounce).mul(float(1).sub(bowl.mul(0.06))), 1);
  return material;
}

/** Host lighting for the grass. Test the ray from the local turf plane to
 * the sun against the ball, in ball radii. Both blades and the ground use it. */
export function ballShadow(sun: THREE.Node<"vec3">) {
  const centre = uniform(new THREE.Vector4());
  const slope = uniform(new THREE.Vector2());
  const offset = (xz: THREE.Node<"vec2">) => centre.xz.sub(xz).div(BALL_RADIUS);
  return {
    centre, slope,
    sun(xz: THREE.Node<"vec2">) {
      const d = offset(xz);
      const ray = vec3(d.x, centre.y.add(dot(slope, d)), d.y);
      const projection = max(dot(ray, sun), float(0));
      const miss = ray.sub(sun.mul(projection));
      const edge = smoothstep(float(0.73), float(1.34), dot(miss, miss));
      return mix(float(1), edge, centre.w);
    },
    sky(xz: THREE.Node<"vec2">) {
      const d = offset(xz);
      const near = float(1).sub(smoothstep(float(0.12), float(2.2), dot(d, d)));
      return float(1).sub(near.mul(centre.w).mul(0.67));
    },
  };
}
