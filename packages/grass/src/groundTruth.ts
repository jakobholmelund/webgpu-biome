import * as THREE from "three/webgpu";
import { clamp, dot, float, ivec2, max, min, mix, screenCoordinate, smoothstep, step, texture, textureLoad, uniform, uniformArray, vec2, vec4 } from "three/tsl";
import { MAX_SPECIES } from "./species.ts";

type Float = THREE.Node<"float">;
type Int = THREE.Node<"int">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;
const SIZE = 256;

// An independent atlas. Replacing a colour or normal map must never
// replace the height field of the shoots that stand above that surface.
export function virtualCanopy(reliefLayers = true, coverageLayers = false) {
  // Share the binding. A standalone Course Scale only allocates occupancy.
  const first = reliefLayers ? MAX_SPECIES : 0;
  const atlas = new THREE.DataArrayTexture(null, SIZE, SIZE, first + (coverageLayers ? MAX_SPECIES : 0));
  atlas.source.dataReady = false;
  atlas.wrapS = atlas.wrapT = THREE.RepeatWrapping;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.magFilter = THREE.LinearFilter;
  atlas.generateMipmaps = true;
  atlas.needsUpdate = true;
  const base = texture(atlas);
  const enabled = uniform(0).setName("grassGroundTruth");
  const layers = Array.from({ length: MAX_SPECIES }, () => new THREE.Vector2());
  const info = uniformArray(layers, "vec2");
  const layer = (k: Int) => info.element(k) as unknown as Vec2;

  // Four bilinear reads integrate the sixteen samples in a 4x4 footprint.
  // Keep height, height spread and two signed slopes through the mip chain.
  function baker(relief: THREE.Texture) {
    const target = new THREE.RenderTarget(SIZE, SIZE, { depthBuffer: false });
    const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
    const at = (x: number, y: number) => texture(relief, screenCoordinate.xy.add(vec2(x, y)).div(SIZE)).level(float(0)).r;
    const a = at(-0.25, -0.25), b = at(0.25, -0.25), c = at(-0.25, 0.25), d = at(0.25, 0.25);
    const spread = max(max(a, b), max(c, d)).sub(min(min(a, b), min(c, d)));
    const sx = b.add(d).sub(a.add(c)).mul(0.35).add(0.5);
    const sz = c.add(d).sub(a.add(b)).mul(0.35).add(0.5);
    mat.fragmentNode = vec4(a.add(b).add(c).add(d).mul(0.25), spread, sx, sz);
    const quad = new THREE.QuadMesh(mat);
    // Count actual opaque samples at four heights *before* filtering.
    // Linear mip reduction then preserves their fractional area, even
    // for a blade narrower than a texel. No threshold on the filtered mip.
    const mask = coverageLayers ? new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false }) : null;
    if (mask) {
      const origin = screenCoordinate.xy.sub(0.5).mul(4);
      const cuts = vec4(0.004, 0.18, 0.38, 0.6);
      let hits: Vec4 = vec4(0);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const h = textureLoad(relief, ivec2(origin.add(vec2(x, y)))).r;
        hits = hits.add(step(cuts, vec4(h)));
      }
      mask.fragmentNode = hits.mul(1 / 16);
    }
    const coverage = mask ? new THREE.QuadMesh(mask) : null;
    return {
      write(renderer: THREE.WebGPURenderer, row: number, tile: number, last: boolean) {
        renderer.setRenderTarget(target);
        try {
          if (reliefLayers) {
            quad.render(renderer);
            atlas.mipmapsAutoUpdate = last && !coverage;
            renderer.copyTextureToTexture(target.texture, atlas, null, new THREE.Vector3(0, 0, row));
          }
          if (coverage) {
            coverage.render(renderer);
            atlas.mipmapsAutoUpdate = last;
            renderer.copyTextureToTexture(target.texture, atlas, null, new THREE.Vector3(0, 0, first + row));
          }
        } finally {
          atlas.mipmapsAutoUpdate = true;
        }
        layers[row].set(0, 1 / tile);
      },
      release: () => target.dispose(),
      dispose() { target.dispose(); mat.dispose(); mask?.dispose(); },
    };
  }

  // A continuous optical handoff, applied before the existing rank fade.
  // Leave the lie and crest silhouettes to real geometry.
  function transfer(k: Int, dist: Float, cosine: Float, width: Float, pixel: Float, tall: Float) {
    const small = float(1).sub(smoothstep(float(0.7), float(4.4), width.div(max(pixel, float(1e-6)))));
    const start = smoothstep(float(0.48), float(1.6), dist);
    const depth = smoothstep(float(4), float(28), dist);
    const visible = smoothstep(float(0.009), float(0.085), cosine);
    const field = float(1).sub(smoothstep(float(0.09), float(0.32), tall).mul(0.7));
    return enabled.mul(layer(k).x).mul(start).mul(visible).mul(field)
      .mul(mix(small.mul(0.61), float(0.89), depth));
  }

  function shade(k: Int, xz: Vec2, dx: Vec2, dy: Vec2, eye: Vec3, sun: Vec3, height: Float, lay: Vec2, pixel: Float) {
    const scale = layer(k).y;
    const coordinate = xz.mul(scale);
    const sample = (uv: Vec2) => texture(base, uv).grad(dx.mul(scale), dy.mul(scale)).depth(k) as unknown as Vec4;
    const crown = sample(coordinate);
    const relief = min(height.mul(scale), float(0.19));
    const offset = eye.xz.mul(relief.div(max(eye.y, float(0.23))));
    const hit = sample(coordinate.add(offset.mul(crown.x.sub(0.48))));
    const point = coordinate.add(offset.mul(hit.x.sub(0.48)));
    const occ = sample(point.add(sun.xz.mul(relief).mul(0.28).div(max(sun.y, float(0.2)))));
    const blocker = max(float(0), occ.x.sub(hit.x).add(occ.y.mul(0.28)).sub(0.09));
    const normal = hit.zw.sub(0.5);
    const facing = dot(normal, sun.xz).mul(-0.72).add(dot(normal, eye.xz).mul(-0.28));
    const grain = dot(lay, eye.xz).mul(dot(lay, sun.xz)).mul(0.056);
    const fine = float(1).sub(smoothstep(float(0.012), float(0.07), pixel));
    const reliefLight = facing.add(hit.x.sub(crown.x).mul(0.26)).sub(blocker.mul(0.48));
    return clamp(reliefLight.mul(fine).add(grain), float(-0.36), float(0.34));
  }
  function coverage(k: Int, xz: Vec2, dx: Vec2, dy: Vec2) {
    const scale = layer(k).y;
    const uv = xz.mul(scale);
    const tap = (spread: number) => texture(base, uv)
      .grad(dx.mul(scale).mul(spread), dy.mul(scale).mul(spread)).depth(k.add(first)) as unknown as Vec4;
    // Preserve species brightness by measuring occupancy relative to
    // the wider neighbourhood. Both converge to the same final mip.
    const delta = tap(1).sub(tap(6));
    return dot(delta, vec4(0.11, 0.16, 0.19, 0.15)).mul(layer(k).x);
  }
  function advance() {
    for (const layer of layers) if (layer.y > 0) layer.x = Math.min(1, layer.x + 1 / 12);
  }
  return { enabled, baker, transfer, shade, coverage, advance, invalidate(k: number) { layers[k].set(0, 0); }, dispose: () => atlas.dispose() };
}
