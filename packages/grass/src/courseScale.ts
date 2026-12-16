import * as THREE from "three/webgpu";
import { Fn, If, abs, clamp, dot, float, floor, int, length, max, min, mix, screenCoordinate, smoothstep, texture, uniform, vec4 } from "three/tsl";

type Scalar = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec4 = THREE.Node<"vec4">;

const SIDE = 704;
const WIDTHS = [32, 144, 360, 864];
type Origin = { x: number; z: number };
type Rect = Origin & { width: number; height: number };

// Integer world texels. Exclude the new columns from the row update so a
// diagonal move never shades the corner twice.
export function enteringStrips(old: Origin | undefined, next: Origin, size = SIDE): Rect[] {
  const { x, z } = next;
  if (!old || Math.abs(x - old.x) >= size || Math.abs(z - old.z) >= size) {
    return [{ x, z, width: size, height: size }];
  }
  const dx = x - old.x, dz = z - old.z;
  const strips: Rect[] = [];
  if (dx) strips.push({ x: dx > 0 ? old.x + size : x, z, width: Math.abs(dx), height: size });
  if (dz) strips.push({ x: Math.max(old.x, x), z: dz > 0 ? old.z + size : z, width: size - Math.abs(dx), height: Math.abs(dz) });
  return strips;
}

// Split the copy, not the shading draw, where a strip wraps in the atlas.
export function wrappedCopies(rect: Rect, size = SIDE) {
  const parts = (start: number, count: number) => {
    const to = ((start % size) + size) % size;
    const first = Math.min(count, size - to);
    const result = [{ from: 0, to, count: first }];
    if (first < count) result.push({ from: first, to: 0, count: count - first });
    return result;
  };
  return parts(rect.x, rect.width).flatMap(x => parts(rect.z, rect.height).map(z => ({ x, z })));
}

export function courseClipmaps() {
  const enabled = uniform(0).setName("grassCourseScale");
  const atlas = new THREE.DataArrayTexture(null, SIDE, SIDE, WIDTHS.length * 2);
  atlas.source.dataReady = false;
  atlas.wrapS = atlas.wrapT = THREE.RepeatWrapping;
  atlas.minFilter = atlas.magFilter = THREE.LinearFilter;
  atlas.needsUpdate = true;
  const image = texture(atlas);
  const scratch = new THREE.RenderTarget(SIDE, SIDE, { depthBuffer: false });
  scratch.scissorTest = true;
  const region = uniform(new THREE.Vector3());
  const origins: Origin[] = [];
  const box = new THREE.Box2(), dest = new THREE.Vector3();
  const quads: THREE.QuadMesh[] = [];
  const stats = { texels: 0, draws: 0 };
  let revision = "";
  function prepare(bake: (xz: Vec2, geometry: boolean) => Vec4) {
    const xz = screenCoordinate.xy.add(region.xy).mul(region.z);
    for (const geometry of [false, true]) {
      const mat = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
      mat.fragmentNode = bake(xz, geometry);
      quads.push(new THREE.QuadMesh(mat));
    }
  }

  function update(renderer: THREE.WebGPURenderer, eye: THREE.Vector3, key: string) {
    stats.texels = stats.draws = 0;
    if (!enabled.value) return;
    if (revision !== key) {
      origins.length = 0;
      revision = key;
    }
    const before = renderer.getRenderTarget();
    try {
      WIDTHS.forEach((width, level) => {
        const step = width / SIDE;
        // Snap to groups of 16 texels. The transition ends before
        // the closest possible edge, even after a snap.
        const snap = (v: number) => Math.round(v / (step * 16)) * 16 - SIDE / 2;
        const next = { x: snap(eye.x), z: snap(eye.z) };
        for (const rect of enteringStrips(origins[level], next)) {
          region.value.set(rect.x, rect.z, step);
          scratch.scissor.set(0, 0, rect.width, rect.height);
          renderer.setRenderTarget(scratch);
          const copies = wrappedCopies(rect);
          stats.texels += rect.width * rect.height;
          quads.forEach((quad, pass) => {
            quad.render(renderer);
            stats.draws++;
            for (const { x, z } of copies) {
              box.min.set(x.from, z.from);
              box.max.set(x.from + x.count, z.from + z.count);
              dest.set(x.to, z.to, level * 2 + pass);
              renderer.copyTextureToTexture(scratch.texture, atlas, box, dest);
            }
          });
        }
        origins[level] = next;
      });
    } finally {
      if (stats.texels) renderer.setRenderTarget(before);
    }
  }

  function sample(xz: Vec2, distance: Scalar, dx: Vec2, dy: Vec2, sweep: Scalar) {
    // A grazing pixel spans a long strip. Integrate along its major
    // axis and choose the mip by the residual footprint of each tap.
    const axis = dot(dx, dx).greaterThan(dot(dy, dy)).select(dx, dy);
    const major = max(length(axis), float(1e-6));
    const minor = abs(dx.x.mul(dy.y).sub(dx.y.mul(dy.x))).div(major);
    const stretch = smoothstep(float(1.3), float(3), major.div(max(minor, float(1e-6))));
    const footprint = mix(major, max(minor, major.mul(0.5)), stretch);
    const radius = max(distance, footprint.mul(90));
    const level = smoothstep(float(10), float(14), radius)
      .add(smoothstep(float(49), float(65), radius)).add(smoothstep(float(120), float(163), radius));
    const lo = min(floor(level), float(2));
    const width = lo.lessThan(1).select(float(32), lo.lessThan(2).select(float(144), float(360)));
    const next = lo.lessThan(1).select(float(144), lo.lessThan(2).select(float(360), float(864)));
    const span = axis.mul(stretch).mul(sweep.mul(0.045).add(0.25));
    const t = clamp(level.sub(lo), float(0), float(1));
    const taps = (size: Scalar, layer: THREE.Node<"int">) => Fn(() => {
      // The outer 2% is reserved for the centred taps, including
      // after snapping. Never sample the opposite side of a ring.
      const uv = xz.div(size);
      const out = vec4(0).toVar();
      If(stretch.greaterThan(0), () => {
        const delta = span.div(max(size, major.mul(16)));
        const a = texture(image, uv.sub(delta)).level(float(0)).depth(layer) as unknown as Vec4;
        const b = texture(image, uv.add(delta)).level(float(0)).depth(layer) as unknown as Vec4;
        out.assign(a.add(b).mul(0.5));
      }).Else(() => {
        out.assign(texture(image, uv).level(float(0)).depth(layer) as unknown as Vec4);
      });
      return out;
    })() as unknown as Vec4;
    const base = vec4(0).toVar();
    const shape = vec4(0).toVar();
    const id = int(lo.mul(2)).toVar();
    If(t.lessThanEqual(0), () => {
      base.assign(taps(width, id));
      shape.assign(taps(width, id.add(1)));
    }).ElseIf(t.greaterThanEqual(1), () => {
      base.assign(taps(next, id.add(2)));
      shape.assign(taps(next, id.add(3)));
    }).Else(() => {
      base.assign(mix(taps(width, id), taps(next, id.add(2)), t));
      shape.assign(mix(taps(width, id.add(1)), taps(next, id.add(3)), t));
    });
    return { base, shape };
  }
  return {
    enabled, prepare, update, sample, stats,
    invalidate() { origins.length = 0; },
    dispose() {
      atlas.dispose();
      scratch.dispose();
      for (const quad of quads) (quad.material as THREE.Material).dispose();
    },
  };
}
