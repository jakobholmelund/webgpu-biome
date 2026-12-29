// The pond: the light the water gives back of what stands round it, over what shows through from below. The mirror
// picture is drawn once a frame from under the water, at half the size, without the grass.

import * as THREE from "three/webgpu";
import { Fn, If, abs, cameraPosition, clamp, dot, exp, float, length, max, mix, normalize, positionWorld, pow, smoothstep, sqrt, texture, uniform, vec2, vec3, vec4 } from "three/tsl";

import { rings } from "./life.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** How much of what lies in it a metre of water hides: a clear lake's. A pool in a wood is brown with leaves. */
const MURK = 0.2;
/** Two trains of long, low ripples, the finer one lost with distance: x how far the surface leans across, y along. */
const ripples = (noise: THREE.Texture, time: Float, xz: Vec2, away: Float): Vec2 => {
  const a = texture(noise, vec2(xz.x.mul(0.96).add(xz.y.mul(0.28)).div(9), xz.y.mul(0.96).sub(xz.x.mul(0.28)).div(3.4).add(time.mul(0.021)))).level(clamp(away.div(26), 0, 3));
  const b = texture(noise, vec2(xz.x.mul(0.99).sub(xz.y.mul(0.14)).div(4.1).sub(time.mul(0.008)), xz.y.mul(0.99).add(xz.x.mul(0.14)).div(1.5).add(time.mul(0.034)))).level(clamp(away.div(18), 0, 3.4));
  return vec2(a.g.sub(0.5).mul(0.6).add(b.r.sub(0.5).mul(0.4)), a.r.mul(0.6).add(b.g.mul(0.4)).sub(0.5)) as unknown as Vec2;
};
/** Metres of water between a thing `deep` metres down and the eye, for each metre of its depth. (Light goes down into water steeper than it came.) */
const slant = (look: Vec3): Float => float(1).div(sqrt(max(float(1).sub(float(1).sub(look.y.mul(look.y)).mul(0.565)), 0.1))) as unknown as Float;

/**
 * What water does to the things that stand in it, for whoever draws them: `seen` is laid on a thing's finished colour and `lit` on how much
 * of the sun it has. Water takes the red first, so a stone goes green and then blue the longer the way through it is; what makes it murky
 * takes all colours alike.
 */
export function createWading(o: { noise: THREE.Texture; time: Float; sun: Vec3; deep: readonly [number, number, number]; murk?: number }) {
  const most = Math.max(...o.deep), takes = vec3(...o.deep.map((v) => 0.06 + 0.32 * (1 - v / most) + 0.12 * ((o.murk ?? MURK) / MURK - 1)) as [number, number, number]);
  return {
    seen(colour: Vec3, at: Vec3): Vec3 {
      return colour.mul(exp(takes.mul(max(at.y.negate(), 0)).mul(slant(normalize(cameraPosition.sub(at)) as unknown as Vec3).add(1)).negate())) as unknown as Vec3;
    },
    /** The net of light that the ripples throw on a bed the sun reaches: clearest a hand's depth down, gone at two metres. */
    lit(at: Vec3): Float {
      return Fn(() => {
        const down = at.y.negate().toConst(), much = float(1).toVar();
        const away = cameraPosition.distance(at).toConst();
        If(down.greaterThan(0.01).and(down.lessThan(2.4)).and(away.lessThan(40)), () => {
          const xz = vec2(at.x, at.z).add(vec2(o.sun.x, o.sun.z).div(max(o.sun.y, 0.25)).mul(down.mul(0.7))).toConst();
          const a = texture(o.noise, vec2(xz.x.mul(0.8).add(xz.y.mul(0.6)), xz.y.mul(0.8).sub(xz.x.mul(0.6))).div(1.9).add(o.time.mul(0.013))).level(float(0)).toConst(), b = texture(o.noise, xz.div(1.45).sub(vec2(o.time.mul(0.011), o.time.mul(-0.008))).add(a.g.mul(0.12))).level(float(0));
          const net = pow(max(float(1).sub(abs(a.r.sub(b.g)).mul(5.5)), 0), float(2.4));
          much.addAssign(net.mul(1.5).sub(0.3).mul(smoothstep(0.02, 0.3, down)).mul(float(1).sub(smoothstep(0.7, 2.4, down))).mul(float(1).sub(smoothstep(18, 40, away))));
        });
        return much;
      })() as unknown as Float;
    },
    /** How far beside its place a dot of the bed is seen, bent by the ripple over it (m). */
    bent(at: Vec3): Vec2 {
      return Fn(() => {
        const out = vec2(0).toVar(), down = at.y.negate().toConst();
        If(down.greaterThan(0.01).and(down.lessThan(4)), () => {
          const to = cameraPosition.sub(at).toConst(), over = vec2(at.x, at.z).add(vec2(to.x, to.z).mul(down.div(max(to.y.add(down), 0.05)))).toConst();
          out.assign(ripples(o.noise, o.time, over as unknown as Vec2, length(to) as unknown as Float).mul(vec2(0.2, 0.3)).mul(smoothstep(0, 0.5, down)).mul(min2(down, 1.2)));
        });
        return out;
      })() as unknown as Vec2;
    },
  };
}
export type Wading = ReturnType<typeof createWading>;
const min2 = (a: Float, b: number): Float => clamp(a, 0, b) as unknown as Float;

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
  /** How much of what lies in it a metre of water hides (0.2, a clear lake's). */
  murk?: number;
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
    const away = length(cameraPosition.sub(at));
    // (No shore is a line: the last of a wave runs up and draws back, a step wide, and lies between the pebbles.)
    const lap = texture(o.noise, vec2(xz.x.div(3.1).add(o.time.mul(0.013)), xz.y.div(3.1).sub(o.time.mul(0.017)))).level(float(0)).r, grain = texture(o.noise, xz.div(0.62)).level(clamp(away.div(9), 0, 4)).g;
    const bed = o.ground(xz).negate(), deep = bed.add(lap.sub(0.5).mul(0.05).add(grain.sub(0.5).mul(0.034)).mul(float(1).sub(smoothstep(0.05, 0.2, bed)))).toConst();
    const lean = ripples(o.noise, o.time, xz as unknown as Vec2, away as unknown as Float).toConst(), ring = rings(xz, o.time);
    const rise = lean.y.add(ring.y.mul(0.5)), side = lean.x.add(ring.x.mul(0.5));
    const calm = smoothstep(0, 0.5, deep);

    const clip = seen.mul(vec4(at, 1));
    const uv = vec2(clip.x.div(clip.w).mul(0.5).add(0.5), float(0.5).sub(clip.y.div(clip.w).mul(0.5)));
    // (Nearer the eye a ripple moves the picture farther, and far more up and down than across.)
    const reach = smoothstep(0, 1, float(9).div(away.add(5))).mul(0.055).add(0.011).mul(calm);
    const picture = mirror.sample(clamp(uv.add(vec2(side.mul(0.32), rise).mul(reach)), vec2(0.002), vec2(0.998))).rgb;

    const look = normalize(cameraPosition.sub(at));
    const flat = normalize(vec3(side.mul(0.10), 1, rise.mul(0.16)));
    const glance = pow(float(1).sub(clamp(dot(flat, look), 0, 1)), float(5)).mul(0.96).add(0.04);
    // (A film of it over stones is as rough as they are and mirrors little.)
    const share = clamp(glance, 0, 0.97).mul(smoothstep(-0.01, 0.075, deep).mul(0.8).add(0.2)).toConst();
    const sunny = o.sunAt(xz);
    const body = mix(vec3(...o.shallow), vec3(...o.deep), float(1).sub(exp(max(deep, 0).mul(-1.7)))).mul(sunny.mul(0.5).add(0.55)).mul(rise.mul(0.2).add(1)).mul(o.day);
    const half = normalize(o.sun.add(look));
    const spark = pow(max(dot(normalize(vec3(side.mul(0.34), 1, rise.mul(0.6))), half), 0), float(420));
    // What the water itself hides of its bed goes by how long the way through it is, there and back: over a hand's depth it is as good as
    // clear, whatever it mirrors, and far out nothing of the bed is left. (The way as the picture has it, straight on: light bends down
    // into water, but the bed is drawn where a straight look finds it, and where that is far off its brow would stand as a line.)
    const gone = float(1).sub(exp(max(deep, 0).mul(float(1).div(max(look.y, 0.11)).add(1)).mul(-(o.murk ?? MURK)))).toConst();
    const cover = gone.add(share).sub(gone.mul(share)).toConst(), edge = smoothstep(-0.004, 0.02, deep);
    const col = mix(body.mul(gone), picture, share).add(o.glint.mul(spark).mul(sunny).mul(calm)).div(max(cover, 0.02));
    return vec4(o.air(col as unknown as Vec3, at), cover.mul(edge));
  })();

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(o.width, o.depth).rotateX(-Math.PI / 2), mat);
  mesh.position.set(o.x, 0, o.z);
  mesh.renderOrder = 5;
  mesh.name = "grove-pond";

  const size = new THREE.Vector2(), ahead = new THREE.Vector3(), over = new THREE.Vector4(), corner = new THREE.Vector4();
  /** The turned eye sees nothing under the water: its near plane is laid along the surface, or a stone on the bed would stand in the mirror. */
  const clip = () => {
    const p = eye.projectionMatrix.elements, back = eye.matrixWorld.elements, inverse = eye.projectionMatrixInverse;
    // (The surface, 2 cm down, as a plane in the eye's own space.)
    over.set(back[1], back[5], back[9], back[13] + 0.02);
    let far = Infinity;
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      corner.set(x, y, eye.reversedDepth ? 0 : 1, 1).applyMatrix4(inverse).divideScalar(corner.w || 1e-9);
      const d = over.dot(corner);
      if (d > 0) far = Math.min(far, -corner.z / d);
    }
    if (!Number.isFinite(far)) return;
    over.multiplyScalar(far);
    // (Depth from 0 at that plane to 1 at the far corner nearest to it; the other way round where depth is kept reversed.)
    const s = eye.reversedDepth ? -1 : 1, w = eye.reversedDepth ? 1 : 0;
    p[2] = w * p[3] + s * over.x; p[6] = w * p[7] + s * over.y; p[10] = w * p[11] + s * over.z; p[14] = w * p[15] + s * over.w;
    inverse.copy(eye.projectionMatrix).invert();
  };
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
      clip();
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      draw(eye);
      renderer.setRenderTarget(before);
    },
    dispose() { target.dispose(); mesh.geometry.dispose(); mat.dispose(); },
  };
}
export type Pond = ReturnType<typeof createPond>;
