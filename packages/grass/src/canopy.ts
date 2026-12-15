import * as THREE from "three/webgpu";
import { clamp, dot, float, length, max, mix, smoothstep, texture, uniform, vec2 } from "three/tsl";
import { CANOPY_TABLE } from "./canopyTable.ts";

type Scalar = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

// Four five-row slices. Sample at texel centres and interpolate the two
// neighbouring sun elevations. The sun is shared across the whole frame.
export function canopySlice(sunY: number) {
  const position = Math.max(0, Math.min(3, (sunY - 0.13) / 0.28));
  const first = Math.min(2, Math.floor(position));
  return { first, blend: position - first };
}

export function canopyLighting() {
  const pixels = new Uint8Array(9 * 20 * 4);
  for (let i = 0; i < 9 * 20; i++) {
    pixels.set(CANOPY_TABLE.subarray(3 * i, 3 * i + 3), 4 * i);
    pixels[4 * i + 3] = 255;
  }
  const table = new THREE.DataTexture(pixels, 9, 20);
  table.minFilter = table.magFilter = THREE.LinearFilter;
  table.needsUpdate = true;
  const params = uniform(new THREE.Vector3());
  function update(enabled: boolean, sunY: number) {
    const { first, blend } = canopySlice(sunY);
    params.value.set(Number(enabled), first * 0.25, blend);
  }

  // A pixel covers several partly edge-on blades before it covers even
  // one face-on blade. Hand their share to the ground, never to the width
  // of the surviving blades. Both passes use the same mean species width.
  function transfer(width: Scalar, pixel: Scalar, cut: Scalar) {
    const px = width.div(max(pixel, float(1e-6)));
    return float(1).sub(smoothstep(float(0.32), float(2.55), px)).mul(cut).mul(params.x).mul(0.44);
  }

  function response(eye: Vec3, sun: Vec3, lay: Vec2, stripes: Scalar) {
    const view = eye.xz.div(max(length(eye.xz), float(1e-4)));
    const light = sun.xz.div(max(length(sun.xz), float(1e-4)));
    const az = dot(view, light);
    const v = clamp(eye.y.sub(0.12).div(0.21), float(0), float(4));
    const uv = vec2(az.mul(4).add(4.5).div(9), v.add(0.5).div(20).add(params.y));
    const a = texture(table, uv).level(float(0));
    const b = texture(table, uv.add(vec2(0, 0.25))).level(float(0));
    const coefficients = mix(a.rgb, b.rgb, params.z).mul(255 / 256).sub(0.5);
    // The sampled sun is on the right. Mirror the transverse coefficient
    // when it is on the left. At the zenith there is no azimuth.
    const right = vec2(view.y, view.x.negate());
    const side = clamp(dot(right, light).mul(8), float(-1), float(1));
    const along = dot(view, lay).mul(coefficients.y);
    const across = dot(right, lay).mul(coefficients.z).mul(side);
    const direction = along.add(across).mul(stripes).add(coefficients.x);
    const visible = smoothstep(float(0), float(0.48), length(eye.xz)).mul(smoothstep(float(0), float(0.35), length(sun.xz)));
    return float(1).add(clamp(direction, float(-0.36), float(0.42)).mul(visible));
  }
  return { update, enabled: params.x, transfer, response, dispose: () => table.dispose() };
}
