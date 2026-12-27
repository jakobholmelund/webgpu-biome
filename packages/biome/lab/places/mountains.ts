// A range (`raiseRange`) as the skyline of a place: one mesh, fine where the land is broken; walls, ledges, fallen rock, snow,
// grass and wood by where each would be. It throws its shade over the whole valley, so that at evening the meadow is dark
// while the summits still stand in the sun.

import * as THREE from "three/webgpu";
import { Fn, Loop, clamp, dot, float, length, max, min, mix, normalize, positionWorld, pow, sin, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { pipelinesOf } from "webgpu-stage";
import type { MountainRange } from "../../src/index.ts";
import { evenMesh } from "../grove/land.ts";
import type { Skyline, SkylineOptions } from "./make.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export interface RangeLook {
  /** How thick the wood stands at a place (0..1), by its height, its steepness (0 flat, 1 upright) and how hollow it lies (-1..1). */
  wood(x: number, z: number, y: number, steep: number, hollow: number): number;
  /** Above this grass gives way to fallen rock, and above that snow lies the year round (m over the water). */
  bare: number; snow: number;
  /** Drawn from here outward (m from the middle of the place) to here. */
  from: number; to: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Dots along a side of the picture of what the range shades. */
const SHADE = 512;

/** What a grid of heights says of each of its points: its slope, and how it lies to what is round it, near and far. */
export function survey(range: MountainRange) {
  const { n, cell, heights: h } = range, soft = blurred(blurred(h, n, 5), n, 5), broad = blurred(blurred(h, n, 20), n, 20);
  return {
    /** How it falls toward east and south (m a metre). */
    fall: (k: number) => { const i = k % n, j = (k / n) | 0; return [(h[j * n + Math.min(n - 1, i + 1)] - h[j * n + Math.max(0, i - 1)]) / (2 * cell), (h[Math.min(n - 1, j + 1) * n + i] - h[Math.max(0, j - 1) * n + i]) / (2 * cell)] as const; },
    /** Metres over the mean of what is round it: under 0 in a gully, over it on a ridge. */
    near: (k: number) => h[k] - soft[k], far: (k: number) => h[k] - broad[k],
  };
}

export function createRange(o: SkylineOptions, range: MountainRange, look: RangeLook): Skyline {
  const { n, cell, x0, z0, heights: h, flow } = range, all = n * n, side = n * cell;
  const lies = survey(range), land = new Uint8Array(all * 4), grown = new Uint8Array(all * 4), high = new Uint16Array(all);
  for (let k = 0; k < all; k++) {
    const [gx, gz] = lies.fall(k), l = Math.hypot(gx, 1, gz), near = lies.near(k), x = x0 + (k % n) * cell, z = z0 + ((k / n) | 0) * cell;
    land.set([127.5 - (127.5 * gx) / l, 127.5 - (127.5 * gz) / l, 255 * clamp01(0.6 + near / 30), 255 * clamp01(0.55 + lies.far(k) / 150)], k * 4);
    grown.set([255 * clamp01(look.wood(x, z, h[k], 1 - 1 / l, -near / 12)), 255 * smooth(6, 9.6, Math.log(flow[k])), 0, 255], k * 4);
    high[k] = THREE.DataUtils.toHalfFloat(h[k]);
  }
  const done: { dispose(): void }[] = [];
  const picture = (data: Uint8Array | Uint16Array, format: THREE.PixelFormat, type: THREE.TextureDataType, mips: boolean) => {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, n, n, format, type);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.generateMipmaps = mips;
    t.anisotropy = mips ? 8 : 1;
    t.needsUpdate = true;
    done.push(t);
    return t;
  };
  const landMap = picture(land, THREE.RGBAFormat, THREE.UnsignedByteType, true), grownMap = picture(grown, THREE.RGBAFormat, THREE.UnsignedByteType, true), highMap = picture(high, THREE.RedFormat, THREE.HalfFloatType, false);
  const inMap = (xz: Vec2) => xz.sub(vec2(x0, z0)).div(cell).add(0.5).div(n) as unknown as Vec2;

  // ---- What it shades ----
  const target = new THREE.RenderTarget(SHADE, SHADE, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, samples: 0 });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.minFilter = target.texture.magFilter = THREE.LinearFilter;
  target.texture.name = "place-range-light";
  const toward = uniform(new THREE.Vector3(0, 1, 0)), laying = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
  laying.fragmentNode = Fn(() => {
    const at = uv().toConst(), up = texture(highMap, at).level(float(0)).r.add(1.5).toConst(), across = vec2(toward.x, toward.z), flat = max(length(across), 1e-3).toConst(), way = across.div(flat).toConst(), climb = toward.y.div(flat).toConst(), free = float(1).toVar();
    // (From here toward the sun, in longer and longer steps: how far over the land the line to its middle passes, against how wide it looks from there.)
    Loop(44, ({ i }) => {
      const t = pow(float(i).add(1), 1.6).mul(4), p = at.add(way.mul(t).div(side));
      free.assign(min(free, up.add(climb.mul(t)).sub(texture(highMap, p).level(float(0)).r).div(t.mul(0.011).add(2.5)).add(0.5)));
    });
    return vec4(clamp(free, 0, 1), 0, 0, 1);
  })();
  const quad = new THREE.QuadMesh(laying), litMap = texture(target.texture), light = (xz: Vec2): Float => litMap.sample(clamp(inMap(xz), 0.001, 0.999)).level(float(0)).r as unknown as Float;
  let owed = 2;

  // ---- The land itself ----
  const { corners, triangles } = evenMesh(h, n, (i, j) => 0.3 + 0.0011 * Math.hypot(x0 + i * cell, z0 + j * cell)), at = new Float32Array(corners.length * 3), far = new Float32Array(corners.length);
  corners.forEach((k, q) => { const x = x0 + (k % n) * cell, z = z0 + Math.floor(k / n) * cell; far[q] = Math.hypot(x, z); at.set([x, h[k] - 1.6 * smooth(look.from + 60, look.from, far[q]), z], q * 3); });
  const index: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2], outer = Math.max(far[a], far[b], far[c]);
    // (Neither what the place itself draws, nor what lies behind the sky.)
    if (outer > look.from && outer < look.to && Math.max(at[a * 3 + 1], at[b * 3 + 1], at[c * 3 + 1]) > -0.4) index.push(a, b, c);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.BufferAttribute(at, 3));
  shape.setIndex(index);
  shape.computeBoundingSphere();

  const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  mat.colorNode = Fn(() => {
    const at = positionWorld, flat = vec2(at.x, at.z), place = inMap(flat as unknown as Vec2), lie = texture(landMap, place).toVar(), grows = texture(grownMap, place).toVar(), slant = lie.xy.mul(2).sub(1);
    const own = normalize(vec3(slant.x, max(float(1).sub(dot(slant, slant)), 0.02).sqrt(), slant.y)).toVar(), steep = float(1).sub(own.y).toVar();
    const vast = texture(o.noise, flat.div(1700)), wide = texture(o.noise, flat.div(520)), mid = texture(o.noise, flat.div(150)), small = texture(o.noise, flat.div(47));
    // On a wall the picture has to run with the height, or it would be drawn out down it: seen from the side the wall faces.
    const east = smoothstep(0.38, 0.62, own.x.abs().div(own.x.abs().add(own.z.abs()).add(1e-4))).toVar();
    const onWall = (across: number, high: number, off: number) => mix(texture(o.noise, vec2(flat.x.div(across), at.y.div(high)).add(off)), texture(o.noise, vec2(flat.y.div(across), at.y.div(high)).add(off + 0.41)), east);
    const wall = onWall(330, 250, 0), crag = onWall(137, 118, 0.37), stain = onWall(150, 900, 0.13);
    const rag = wide.g.sub(0.5).mul(0.9).add(mid.g.sub(0.5).mul(0.8)).add(small.g.sub(0.5).mul(0.5)).toVar(), up = at.y.add(rag.mul(60)).toVar();
    // Its beds as they were laid (`bedAt` in src/world/range.ts), and thinner ones in them.
    const b = at.y.add(flat.x.mul(0.11)).sub(flat.y.mul(0.06)).div(range.beds).toVar(), bed = sin(b.mul(3.14).add(sin(b.mul(1.37)).mul(1.3)).add(sin(b.mul(0.61).add(2)).mul(0.8))).mul(0.5).add(0.5);
    const thin = sin(b.mul(21).add(wall.g.mul(5)).add(sin(b.mul(8.3)).mul(2))).mul(0.5).add(0.5);

    const rock = mix(vec3(0.128, 0.122, 0.12), vec3(0.262, 0.246, 0.226), wall.g.mul(0.42).add(crag.b.mul(0.42)).add(bed.mul(0.24)).add(stain.b.mul(0.34)).sub(0.22).clamp(0, 1)).mul(thin.mul(crag.g).mul(0.24).add(0.88)).mul(mix(vec3(0.95, 0.97, 1.04), vec3(1.1, 1, 0.88), vast.g));
    const scree = mix(vec3(0.2, 0.192, 0.18), vec3(0.29, 0.278, 0.256), mid.b.mul(0.5).add(small.b.mul(0.5))).mul(mix(float(0.86), float(1.06), small.a));
    const turf = mix(vec3(0.062, 0.078, 0.028), vec3(0.142, 0.142, 0.058), wide.a.mul(0.5).add(mid.a.mul(0.5)));
    // (Under the trees that stand there, and all there is to see of those that do not.)
    const spire = onWall(190, 330, 0.23), wood = mix(vec3(0.018, 0.029, 0.014), vec3(0.06, 0.08, 0.034), spire.b.mul(0.7).add(small.b.mul(0.3)));

    const upright = smoothstep(0.24, 0.36, steep.add(crag.g.sub(0.5).mul(0.12)).add(crag.b.sub(0.5).mul(0.05))).toVar(), lying = smoothstep(0.1, 0.17, steep.add(mid.g.sub(0.5).mul(0.06)));
    const barren = smoothstep(look.bare - 50, look.bare + 60, up.sub(grows.g.mul(26))).toVar(), trees = grows.r.mul(smoothstep(0.1, 0.5, grows.r.add(mid.b.sub(0.5).mul(0.3)))).toVar();
    const hollow = float(0.6).sub(lie.z).toVar(), cold = up.sub(look.snow).add(hollow.mul(190)).add(grows.g.mul(46)).sub(steep.mul(60)).add(bed.oneMinus().mul(34)).toVar();
    const snow = smoothstep(-16, 26, cold).mul(float(1).sub(smoothstep(0.3, 0.43, steep.add(crag.b.sub(0.5).mul(0.2)).add(crag.g.sub(0.5).mul(0.12))))).toVar();
    const ground = mix(mix(turf, scree, max(barren, lying.mul(smoothstep(0.35, 0.7, wide.b.mul(0.5).add(barren.mul(0.8)))))), rock, upright).toVar();
    const colour = mix(mix(ground, wood, trees.mul(0.92)), vec3(0.8, 0.83, 0.88), snow).toVar();

    const rough = mix(mix(float(0.34), float(1.15), upright), float(0.12), snow);
    const lean = vec3(wall.b.sub(0.5).mul(1.1).add(crag.b.sub(0.5).mul(1.2)).add(mid.b.sub(0.5).mul(0.4)), spire.b.sub(0.5).mul(trees).mul(1.2), wall.a.sub(0.5).mul(1.1).add(crag.a.sub(0.5).mul(1.2)).add(mid.a.sub(0.5).mul(0.4))).mul(rough);
    const n1 = normalize(own.add(lean)), open = lie.z.mul(0.8).add(0.3).mul(lie.w.mul(0.4).add(0.68)).clamp(0, 1.15).mul(mix(float(1), spire.b.mul(0.8).add(0.4), trees)).toVar();
    const facing = max(dot(n1, o.sun), 0).mul(smoothstep(-0.04, 0.2, dot(own, o.sun)));
    const lit = colour.mul(o.sunTint.mul(facing).mul(o.cloud(flat as unknown as Vec2)).mul(light(flat as unknown as Vec2)).mul(smoothstep(0.05, 0.5, open)).add(o.shadeTint.mul(n1.y.mul(0.35).add(0.65)).mul(open)));
    return vec4(o.air(lit as unknown as Vec3, at), 1);
  })();
  const object = new THREE.Mesh(shape, mat);
  object.name = "place-mountains";
  object.renderOrder = 3;
  object.frustumCulled = false;
  return {
    object, light,
    update(sun) {
      const { value } = toward;
      if (value.dot(sun) < 0.99999) { value.copy(sun); owed = Math.max(owed, 1); }
      // (What it is drawn with may still be in the making.)
      else if ((pipelinesOf(o.renderer)?.pending() ?? 0) > 0) owed = 2;
      if (!owed) return false;
      owed--;
      const before = o.renderer.getRenderTarget();
      o.renderer.setRenderTarget(target);
      quad.render(o.renderer);
      o.renderer.setRenderTarget(before);
      return true;
    },
    dispose() { shape.dispose(); mat.dispose(); laying.dispose(); target.dispose(); for (const d of done) d.dispose(); },
  };
}

/** A grid's mean over a square of `r` cells each way. */
function blurred(h: Float32Array, n: number, r: number): Float32Array {
  const pass = (src: Float32Array) => {
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[j * n + Math.min(n - 1, Math.max(0, i))];
      // (Written turned on its side, so that two passes blur both ways and stand it up again.)
      for (let i = 0; i < n; i++) { out[i * n + j] = sum / (2 * r + 1); sum += src[j * n + Math.min(n - 1, i + r + 1)] - src[j * n + Math.max(0, i - r)]; }
    }
    return out;
  };
  return pass(pass(h));
}
