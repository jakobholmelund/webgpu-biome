import * as THREE from "three/webgpu";
import { clamp, dot, float, int, max, min, mix, normalize, sqrt, texture, uniform, vec2, vec3 } from "three/tsl";
import { releaseOnUpload } from "./release.ts";

type Scalar = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;

// One sampler, two linear RGBA8 layers. The second stores signed XZ
// normal, roughness and occlusion. See tools/pack-rough.mjs.
const SIZE = 512;
const REPEATS = 600 / (SIZE * 0.5);
function array(bytes: Uint8Array<ArrayBuffer>, size: number) {
  const tex = new THREE.DataArrayTexture(bytes, size, size, 2);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  releaseOnUpload(tex);
  return tex;
}

export function roughSurface() {
  const maps = texture(array(new Uint8Array(8), 1));
  const enabled = uniform(1).setName("grassLivingRough");
  const ready = uniform(0).setName("grassRoughMaterial");
  let loading: Promise<void> | undefined;
  let disposed = false;

  async function install() {
    if (disposed) return;
    const response = await fetch(new URL("./rough.bin", import.meta.url));
    if (!response.ok || !response.body) throw Error("Cannot read rough material (" + response.status + ")");
    const raw = response.body.pipeThrough(new DecompressionStream("deflate"));
    const data = await new Response(raw).arrayBuffer();
    if (data.byteLength !== SIZE * SIZE * 8) throw Error("Unexpected rough material size");
    if (disposed) return;
    maps.value.dispose();
    maps.value = array(new Uint8Array(data), SIZE);
    ready.value = 1;
  }

  // The mean of the colour layer is neutral, leaving the course in
  // charge of pigment. Twist the sample frame along with the normals.
  function shade(xz: V2, dx: V2, dy: V2, eye: V3, sun: V3, wet: Scalar, light: Scalar) {
    const rotate = (p: V2) => vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).mul(REPEATS);
    const uv = rotate(xz);
    const sample = (slice: number) => texture(maps, uv).grad(rotate(dx), rotate(dy)).depth(int(slice));
    const tips = sample(0), surface = sample(1);
    const xy = surface.xy.mul(2).sub(1);
    const n = vec3(xy.x.mul(0.8).add(xy.y.mul(0.6)), sqrt(max(float(0.01), float(1).sub(dot(xy, xy)))),
      xy.y.mul(0.8).sub(xy.x.mul(0.6)));
    const tilt = clamp(dot(n, sun).sub(sun.y), float(-0.38), float(0.38));
    const roughness = max(float(0.36), surface.b.sub(wet.mul(0.15)));
    const h = max(float(0), dot(n, normalize(eye.add(sun))));
    const a = roughness.mul(roughness);
    const den = h.mul(h).mul(a.mul(a).sub(1)).add(1);
    const shine = min(float(0.48), a.mul(a).div(den.mul(den)).mul(wet.mul(0.044).add(0.014)));
    const open = surface.a.mul(tips.a.mul(0.28).add(0.89));
    const direct = tilt.mul(0.65).add(shine.mul(tips.a)).mul(light);
    return tips.rgb.mul(255 / 128).mul(open).mul(direct.add(1)).mul(mix(vec3(1), vec3(0.85, 0.91, 0.95), wet));
  }

  return {
    enabled, ready, shade,
    load() {
      return loading ??= install().catch(error => { loading = undefined; throw error; });
    },
    dispose() {
      disposed = true;
      maps.value.dispose();
    },
  };
}
