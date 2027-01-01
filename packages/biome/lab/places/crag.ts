// The rock of a range between its grid's cells (5 m) and a stride: ribs and gullies that run down each face the way water
// and stones go, and the fans of what has fallen below them. Drawn once into a picture of the whole range when the place is
// laid, so that a frame reads it with one look, and no part of a mountain is another part's copy.
//
// (Waves across the fall line, each cell of them with a beginning of its own, so that they fork and end as gullies do: the
// way of the erosion filters of Clay John and of Rune Skovbo Johansen.)

import * as THREE from "three/webgpu";
import { Fn, Loop, clamp, float, floor, length, max, mix, normalize, smoothstep, texture, textureLoad, uniform, uv, vec2, vec3, vec4, wgslFn } from "three/tsl";
import { pipelinesOf } from "webgpu-stage";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec4 = THREE.Node<"vec4">;

/** What a mountain is made of, each 0..1: how deep its ribs are cut, how strongly its beds stand out as ledges, how warm its stone is. */
export interface Stone { ribs: number; beds: number; warm: number }
/** Dots along a side of the picture (over 2.7 km: 1.3 m each). */
export const CLOSE = 2048;
/** It is drawn in so many bands, one a frame: all of it at once would hold a weak graphics chip up for long. */
const BANDS = 8;

const hash = wgslFn(/* wgsl */ `
fn cragHash(p: vec2f) -> vec3f {
  var v = vec3u(vec2u(vec2i(floor(p)) + vec2i(40000)), 77u);
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3u(16u));
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v & vec3u(65535u)) / 65535.0;
}`);
/** A slow noise, -1..1. */
const slow = wgslFn(/* wgsl */ `
fn cragSlow(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  let a = mix(cragHash(i).x, cragHash(i + vec2f(1.0, 0.0)).x, u.x);
  let b = mix(cragHash(i + vec2f(0.0, 1.0)).x, cragHash(i + vec2f(1.0, 1.0)).x, u.x);
  return mix(a, b, u.y) * 2.0 - 1.0;
}`, [hash as never]) as unknown as (p: unknown) => Float;
/** Ribs \`wave\` metres apart across \`side\` at a place: how high on one (-1 in the gully, 1 on the rib), and how it falls to the side. */
const ribs = wgslFn(/* wgsl */ `
fn cragRibs(p: vec2f, side: vec2f, wave: f32) -> vec2f {
  let size = wave * 1.7; let q = p / size; let c = floor(q);
  var sum = vec2f(0.0); var all = 0.0;
  for (var a = -1; a < 3; a++) { for (var b = -1; b < 3; b++) {
    let i = c + vec2f(f32(a), f32(b)); let h = cragHash(i); let v = q - i - (h.xy - 0.5) * 0.7;
    let w = max(0.0, exp(-1.7 * dot(v, v)) - 0.02);
    let at = dot(v, side) * 1.7 * 6.2832 * (0.82 + 0.36 * h.x) + h.z * 6.2832;
    sum += vec2f(cos(at), sin(at)) * w; all += w;
  } }
  return sum / max(length(sum), 0.35 * all);
}`, [hash as never]) as unknown as (p: unknown, side: unknown, wave: unknown) => Vec2;

/**
 * The picture: its red and green how the land falls (x and z of its normal), its blue how high on a rib a place lies (0 in a
 * gully), its alpha how deep in fallen stones. `heights`: the range's own, `n` a side. `lies`: its normals and how each place lies to what is
 * round it, which a look between two dots may read.
 */
export function createCrag(o: { renderer: THREE.WebGPURenderer; heights: Float32Array; soft: Float32Array; flowed: THREE.Texture; n: number; cell: number; x0: number; z0: number; beds: number; stone: Stone }): { map: THREE.Texture; /** Draws one band of it after the other: whether all of it is there. */ draw(): boolean; /** Another range, as large and in the same place: drawn anew, band by band. (`flowed` is the caller's to change.) */ become(heights: Float32Array, soft: Float32Array, stone: Stone): void; dispose(): void } {
  const { n, cell } = o, sheet = (h: Float32Array) => { const t = new THREE.DataTexture(h as Float32Array<ArrayBuffer>, n, n, THREE.RedFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; };
  const highMap = sheet(o.heights), softMap = sheet(o.soft);
  const target = new THREE.RenderTarget(CLOSE, CLOSE, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, samples: 0, generateMipmaps: true });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.magFilter = THREE.LinearFilter;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  target.texture.anisotropy = 8;
  target.texture.name = "place-crag";

  /** The height at a place of the grid (in cells) and how it falls there, without a corner anywhere (a cubic B-spline). */
  const smoothAt = (map: THREE.Texture) => Fn(([g]: [Vec2]) => {
    const i = floor(g).toVar(), f = g.sub(i).toVar(), one = f.oneMinus().toVar();
    const w = [one.mul(one).mul(one).div(6), f.mul(f).mul(f.mul(3).sub(6)).add(4).div(6), one.mul(one).mul(one.mul(3).sub(6)).add(4).div(6), f.mul(f).mul(f).div(6)].map((v) => v.toVar());
    const d = [one.mul(one).mul(-0.5), f.mul(f.mul(1.5).sub(2)), one.mul(one.mul(1.5).sub(2)).negate(), f.mul(f).mul(0.5)].map((v) => v.toVar()), sum = vec3(0).toVar();
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) {
      const h = textureLoad(map, clamp(i.add(vec2(a - 1, b - 1)), 0, n - 1).toIVec2()).r;
      sum.addAssign(vec3(h.mul(w[a].x).mul(w[b].y), h.mul(d[a].x).mul(w[b].y), h.mul(w[a].x).mul(d[b].y)));
    }
    return vec3(sum.x, sum.yz.div(cell));
  });
  const cutting = uniform(0), cutAs = ({ ribs }: Stone) => { cutting.value = 0.45 + 0.75 * ribs; };
  cutAs(o.stone);
  const high = smoothAt(highMap), soft = smoothAt(softMap);
  const mat = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
  mat.fragmentNode = Fn(() => {
    const at = uv().toVar(), grid = at.mul(n).sub(0.5).toVar(), p = grid.mul(cell).toVar(), own = high(grid as unknown as Vec2).toVar(), wide = soft(grid as unknown as Vec2).toVar();
    const fall = own.yz.toVar(), broad = wide.yz.toVar(), slope = length(fall).toVar(), y = own.x;
    // Which way down: the broad face's own, and a little of what lies right here, or each bump would have rays of its own.
    const way = broad.add(fall.mul(0.35)).add(vec2(1e-4, 0)).toVar(), wall = smoothstep(0.62, 1.25, slope).toVar();
    // Some faces are cut deep, others are nearly whole.
    const cut = smoothstep(-0.75, 0.55, slow(p.div(170)).add(slow(p.div(61).add(9)).mul(0.45))).mul(0.75).add(0.25).toVar();
    const bed = floor(y.add(p.x.add(o.x0).mul(0.11)).sub(p.y.add(o.z0).mul(0.06)).div(o.beds)).toVar();
    const lean = vec2(0).toVar(), rib = float(0).toVar();
    for (const [wave, deep, much, shifts] of [[74, 0.62, 0.44, 0], [37, 0.66, 0.3, 0], [18, 0.74, 0.16, 1], [8.6, 0.66, 0.1, 1]] as const) {
      const down = normalize(way.add(lean.mul(slope).mul(0.55))), side = vec2(down.y.negate(), down.x).toVar();
      // (The small cracks end at a bed and go on elsewhere in the next.)
      const r = ribs(p.add(shifts ? vec2(bed.mul(37.7), bed.mul(-23.1)) : vec2(wave * 3.1, 11)), side, float(wave)).toVar();
      const here = (shifts ? mix(float(0.35), float(1), smoothstep(-0.5, 0.4, slow(p.div(wave * 3.3).add(wave)))) : float(1)).mul(cut).toVar();
      // (Two faces and an edge between them, not a wave.)
      lean.addAssign(side.mul(r.y.mul(2.2).clamp(-1, 1).mul(cutting.mul(-deep))).mul(here));
      rib.addAssign(r.x.mul(much).mul(here));
    }
    const g = fall.add(lean.mul(slope).mul(mix(float(0.16), float(1.15), wall))).toVar(), up = normalize(vec3(g.x.negate(), 1, g.y.negate()));

    // What has fallen: from here uphill, how soon one comes to the foot of a wall, and whether a gully comes down there.
    const q = grid.toVar(), fallen = float(0).toVar();
    Loop(16, ({ i }) => {
      const s = soft(q as unknown as Vec2).toVar();
      q.addAssign(normalize(s.yz.add(vec2(1e-4, 0))).mul(9 / cell));
      const above = high(q as unknown as Vec2).toVar(), flows = texture(o.flowed, q.add(0.5).div(n)).level(float(0)).g;
      fallen.assign(max(fallen, smoothstep(0.95, 1.5, length(above.yz)).mul(float(1).sub(float(i).div(16))).mul(flows.mul(0.8).add(0.35))));
    });
    const scree = fallen.mul(smoothstep(1.05, 0.78, slope)).mul(1.25).clamp(0, 1);
    return vec4(up.x.mul(0.5).add(0.5), up.z.mul(0.5).add(0.5), rib.mul(0.5).add(0.5).clamp(0, 1), scree) as unknown as Vec4;
  })();
  const quad = new THREE.QuadMesh(mat), programs = pipelinesOf(o.renderer);
  target.scissorTest = true;
  let band = 0, first = true;
  return {
    map: target.texture,
    draw() {
      if (band === BANDS) return true;
      const { renderer } = o, before = renderer.getRenderTarget(), clears = renderer.autoClear, show = () => quad.render(renderer);
      target.scissor.set(0, (band * CLOSE) / BANDS, CLOSE, CLOSE / BANDS);
      renderer.setRenderTarget(target);
      renderer.autoClear = band === 0 && first;
      // (Once its program is there: until then the frame goes on without.)
      const waits = programs ? programs.async(show, quad) > 0 : (show(), false);
      renderer.autoClear = clears;
      renderer.setRenderTarget(before);
      if (waits || ++band < BANDS) return false;
      first = false;
      return true;
    },
    become(heights, soft, stone) {
      for (const [map, data] of [[highMap, heights], [softMap, soft]] as const) { (map.image as { data: Float32Array }).data = data; map.needsUpdate = true; }
      cutAs(stone);
      band = 0;
    },
    dispose() { mat.dispose(); target.dispose(); highMap.dispose(); softMap.dispose(); },
  };
}
