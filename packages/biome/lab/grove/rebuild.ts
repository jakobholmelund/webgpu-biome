// A full picture out of smaller ones. Each frame draws fewer dots than the screen has, every time a part of a dot to one
// side, and is laid into what the frames before it saw, where that still fits.

import * as THREE from "three/webgpu";
import { Fn, abs, clamp, exp, float, floor, int, ivec2, length, max, min, mix, select, smoothstep, sqrt, texture, textureLoad, uniform, uv, vec2, vec3, vec4 } from "three/tsl";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

/** How many frames' worth is kept: more is finer and steadier while nothing moves, less leaves no trail behind what does. */
const KEPT = 14, KEPT_MOVING = 6;
/**
 * The same within a few strides of the eye, where a blade in the wind goes a dot or more a frame and nothing says where it
 * went: from `CLOSE[0]` metres all of it, and none past `CLOSE[1]`. Only where the picture is not what it was: a stone keeps all it had.
 */
const KEPT_CLOSE = 2.5, CLOSE = [3, 11] as const;

const halton = (i: number, base: number) => { let f = 1, r = 0; for (let n = i; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); } return r; };
/** Where in its dot frame `i` looks, from -0.5 to 0.5 each way: spread evenly over as many frames as it takes to see every dot of the full picture some eight times. */
export const lookAside = (i: number, scale: number): [number, number] => {
  const k = (i % Math.max(8, Math.round(8 / (scale * scale)))) + 1;
  return [halton(k, 2) - 0.5, halton(k, 3) - 0.5];
};

// (Brightness and two colour differences, very bright things drawn in: one glint must not outweigh its neighbours.)
const tame = (c: Vec3): Vec3 => {
  const t = c.div(max(c.x, max(c.y, c.z)).add(1)).toConst();
  return vec3(t.x.mul(0.25).add(t.y.mul(0.5)).add(t.z.mul(0.25)), t.x.mul(0.5).sub(t.z.mul(0.5)), t.y.mul(0.5).sub(t.x.mul(0.25)).sub(t.z.mul(0.25)));
};
const untame = (y: Vec3): Vec3 => {
  const t = max(vec3(y.x.add(y.y).sub(y.z), y.x.add(y.z), y.x.sub(y.y).sub(y.z)), 0).toConst();
  return t.div(max(float(1).sub(max(t.x, max(t.y, t.z))), 0.004));
};

/** `colour`: the small picture, in linear light. `depth`: its depths, the nearest the largest. */
export function createRebuild(renderer: THREE.WebGPURenderer, colour: THREE.TextureNode, depth: THREE.TextureNode) {
  const made = () => { const t = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }); t.texture.name = "rebuilt"; t.texture.generateMipmaps = false; return t; };
  const targets = [made(), made()];
  const kept = texture(targets[0].texture), picture = texture(targets[1].texture);
  const small = uniform(new THREE.Vector2(1, 1)), large = uniform(new THREE.Vector2(1, 1)), aside = uniform(new THREE.Vector2()), anew = uniform(1);
  const toWorld = uniform(new THREE.Matrix4()), toBefore = uniform(new THREE.Matrix4());

  /** What was kept, at a place between its dots: a curve through the dots about it, which a hundred frames do not blur. */
  const before = (at: Vec2): Vec4 => {
    const p = at.mul(large), one = floor(p.sub(0.5)).add(0.5).toConst(), f = p.sub(one).toConst();
    const w0 = f.mul(f.mul(float(1).sub(f.mul(0.5))).sub(0.5)), w3 = f.mul(f).mul(f.mul(0.5).sub(0.5)), w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1);
    const w2 = f.mul(f.mul(float(2).sub(f.mul(1.5))).add(0.5)), w12 = w1.add(w2).toConst();
    const a = one.sub(1).div(large).toConst(), b = one.add(w2.div(w12)).div(large).toConst(), c = one.add(2).div(large).toConst();
    const look = (x: Float, y: Float) => kept.sample(vec2(x, y)).level(float(0)) as unknown as Vec4;
    const parts: [Vec4, Float][] = [
      [look(b.x, a.y), w12.x.mul(w0.y)], [look(a.x, b.y), w0.x.mul(w12.y)], [look(b.x, b.y), w12.x.mul(w12.y)], [look(c.x, b.y), w3.x.mul(w12.y)], [look(b.x, c.y), w12.x.mul(w3.y)],
    ];
    let sum: Vec4 = vec4(0), all: Float = float(0);
    for (const [v, w] of parts) { sum = sum.add(v.mul(w)); all = all.add(w); }
    return max(sum.div(all), 0).toConst() as unknown as Vec4;
  };

  const resolve = Fn(() => {
    const at = uv().toConst(), here = at.mul(small).add(aside).toConst(), dot0 = floor(here).toConst(), finer = large.div(small).toConst();
    const sum = vec3(0).toVar(), all = float(0).toVar(), mean = vec3(0).toVar(), square = vec3(0).toVar(), near = float(0).toVar(), fit = float(0).toVar();
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const place = ivec2(clamp(dot0.add(vec2(x, y)), vec2(0), small.sub(1))).toConst();
      const c = tame(textureLoad(colour, place, int(0)).rgb as unknown as Vec3).toConst();
      const off = dot0.add(vec2(x + 0.5, y + 0.5)).sub(here).toConst(), w = exp(off.dot(off).mul(-2.6)).toConst();
      sum.addAssign(c.mul(w)); all.addAssign(w); mean.addAssign(c); square.addAssign(c.mul(c));
      const o = off.mul(finer);
      fit.assign(max(fit, exp(o.dot(o).mul(-0.9))));
      near.assign(max(near, textureLoad(depth, place, int(0)).r as unknown as Float));
    }
    const now = sum.div(all).toConst(), middle = mean.div(9).toConst(), spread = sqrt(max(square.div(9).sub(middle.mul(middle)), 0)).toConst();
    // Where this was in the picture before, as if nothing but the eye had moved: by the nearest thing about, so that an edge goes with what it is the edge of.
    const p = toWorld.mul(vec4(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), near, 1)), q = toBefore.mul(p).toConst();
    const from = q.xy.div(q.w).mul(vec2(0.5, -0.5)).add(0.5).toConst(), moved = length(from.sub(at).mul(large)).toConst();
    const there = from.x.greaterThan(0).and(from.x.lessThan(1)).and(from.y.greaterThan(0)).and(from.y.lessThan(1)).and(anew.lessThan(0.5));
    const old = before(from), was = tame(old.rgb as unknown as Vec3).toConst();
    // (What no dot about here looks like any more, because a leaf has swung away, is brought back to what they do look like.)
    // (Near the eye less is let by. `q.w` over `p.w`: how far off it is, in metres before the eye.)
    const close = float(1).sub(smoothstep(CLOSE[0], CLOSE[1], q.w.div(p.w))).toConst();
    const room = spread.mul(mix(mix(float(1.7), float(1.15), clamp(moved.mul(0.5), 0, 1)), float(0.95), close)).add(0.004).toConst(), away = was.sub(middle).toConst();
    const over = max(abs(away.x).div(room.x), max(abs(away.y).div(room.y), abs(away.z).div(room.z))).toConst(), held = middle.add(away.div(max(over, 1)));
    const other = abs(was.x.sub(now.x)).div(spread.x.add(0.012));
    const most = mix(mix(float(KEPT), float(KEPT_MOVING), clamp(moved.mul(0.25), 0, 1)), float(KEPT_CLOSE), close.mul(smoothstep(0.25, 0.85, other)));
    const had = select(there, min(old.a, most).mul(mix(float(1), float(0.6), clamp(over.sub(1), 0, 1))), float(0)).toConst(), sure = max(fit, 0.02), total = had.add(sure).toConst();
    return vec4(untame(mix(held, now, sure.div(total))), total);
  });
  const material = new THREE.NodeMaterial();
  material.fragmentNode = resolve();
  material.name = "grove-rebuild";
  material.depthTest = material.depthWrite = false;
  const quad = new THREE.QuadMesh(material);

  const through = new THREE.Matrix4(), last = new THREE.Matrix4(), wide = new THREE.Vector2();
  let turn = 0, frame = 0, fresh = true;
  return {
    /** The full picture, in linear light: read it after `draw`. */
    picture,
    /** Which frame it is, for noise that is to be another each time. */
    get frame() { return frame; },
    /** Forget what was kept: after a jump to another place. */
    again() { fresh = true; },
    /** Before the scene is brought up to date: have `camera` look a part of a dot aside, for a picture `scale` as wide and high as the screen's. */
    begin(camera: THREE.PerspectiveCamera, scale: number) {
      renderer.getDrawingBufferSize(wide);
      if (wide.x !== large.value.x || wide.y !== large.value.y) { for (const t of targets) t.setSize(wide.x, wide.y); large.value.copy(wide); fresh = true; }
      small.value.set(Math.floor(wide.x * scale), Math.floor(wide.y * scale));
      // (The renderer gives a camera its own kind of depth the first time it draws with it, which would undo the step aside.)
      if (camera.coordinateSystem !== renderer.coordinateSystem || camera.reversedDepth !== renderer.reversedDepthBuffer) {
        camera.coordinateSystem = renderer.coordinateSystem;
        (camera as unknown as { _reversedDepth: boolean })._reversedDepth = renderer.reversedDepthBuffer;
      }
      camera.updateProjectionMatrix();
      through.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      toWorld.value.copy(through).invert();
      toBefore.value.copy(last);
      const [x, y] = lookAside(frame, scale), e = camera.projectionMatrix.elements;
      aside.value.set(x, y);
      e[8] -= (2 * x) / small.value.x;
      e[9] += (2 * y) / small.value.y;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    },
    /** Lay this frame into the picture (which has the small one drawn first), and give the camera back as it was. */
    draw(camera: THREE.PerspectiveCamera) {
      turn = 1 - turn;
      kept.value = targets[1 - turn].texture;
      picture.value = targets[turn].texture;
      anew.value = fresh ? 1 : 0;
      const target = renderer.getRenderTarget();
      renderer.setRenderTarget(targets[turn]);
      quad.render(renderer);
      renderer.setRenderTarget(target);
      camera.updateProjectionMatrix();
      last.copy(through);
      fresh = false;
      frame++;
    },
    dispose() { for (const t of targets) t.dispose(); material.dispose(); },
  };
}
export type Rebuild = ReturnType<typeof createRebuild>;
