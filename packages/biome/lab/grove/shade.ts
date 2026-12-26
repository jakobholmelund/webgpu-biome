// The grove's sunlight and shade. The wood is drawn twice as the sun sees it: finely round the walker, and once over
// the whole of it. From these two depth pictures come the light in the air (light.ts), on bark, stones and ferns, and,
// laid out over the ground as plain pictures from above, all the light the grass, the soil and the pond stand in.

import * as THREE from "three/webgpu";
import { Fn, If, abs, clamp, float, floor, int, interleavedGradientNoise, ivec2, max, mix, screenCoordinate, smoothstep, step, texture, textureLoad, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { snapOrthoShadowCamera } from "webgpu-stage";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** Half the side of the square round the walker that has fine shade (m), and how far before them it is centred. */
const NEAR = 34, BEFORE = 20;
/** The sun's own width, as the tangent of its radius: how fast a shadow's edge softens with the way from what casts it. */
const SUN_WIDTH = 0.0052;
/** Past this (m) a tree draws no leaves into the fine picture: what stands farther off is looked for in the whole wood's. */
const FAR_OFF = 66;
/** What hides the sun nearer to a leaf than this (m) is its own crown. */
const OWN = 13;
/** The sun is never drawn from lower than this: the picture would be all edge. */
const LOWEST = 0.035;

/** Where `n` taps go in a round patch, evenly. */
const spiral = (n: number) => Array.from({ length: n }, (_, i) => { const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996323; return [Math.cos(a) * r, Math.sin(a) * r] as const; });

function depthPicture(renderer: THREE.WebGPURenderer, half: number, first: number, away: number, name: string) {
  let size = first;
  const make = (what: string) => {
    const depth = new THREE.DepthTexture(size, size);
    depth.type = THREE.FloatType;
    depth.name = `grove-shade-${name}-${what}`;
    return new THREE.RenderTarget(size, size, { count: 0, samples: 0, depthBuffer: true, depthTexture: depth });
  };
  // (Bark is lit from the picture and drawn into it: so it is drawn into one and read from another.)
  let drawn = make("drawn"), read = make("read");
  const map = texture(read.depthTexture!), side = uniform(size);
  const eye = new THREE.OrthographicCamera(-half, half, half, -half, 1, 2 * away), seen = uniform(new THREE.Matrix4()), focus = new THREE.Vector3();
  let begun = false;
  const drop = () => { for (const t of [drawn, read]) { t.depthTexture!.dispose(); t.dispose(); } };
  return {
    half, /** Dots along a side. */ side, eye, seen, map, away,
    /** Another size: it is empty until it is drawn. */
    resize(to: number) {
      if (to === size) return;
      drop();
      size = side.value = to;
      drawn = make("drawn"); read = make("read");
      map.value = read.depthTexture!;
      begun = false;
    },
    draw(sun: THREE.Vector3, at: THREE.Vector3, casters: (eye: THREE.OrthographicCamera) => void) {
      snapOrthoShadowCamera({ camera: eye, sunDir: sun, focus: focus.copy(at), halfExtent: half, resolution: size, distance: away, reversedDepth: true, outViewProj: seen.value });
      const before = renderer.getRenderTarget(), clears = renderer.autoClear;
      renderer.autoClear = true;
      if (!begun) { renderer.setRenderTarget(read); renderer.clear(); begun = true; }
      renderer.setRenderTarget(drawn);
      casters(eye);
      renderer.setRenderTarget(before);
      renderer.autoClear = clears;
      renderer.copyTextureToTexture(drawn.depthTexture!, read.depthTexture!);
    },
    dispose: drop,
  };
}
type DepthPicture = ReturnType<typeof depthPicture>;

/** A place in a picture: across (0..1), and its depth there (1 at the sun's end). */
const placeIn = (p: DepthPicture, at: Vec3) => { const c = p.seen.mul(vec4(at, 1)).toConst(); return vec3(c.x.mul(0.5).add(0.5), float(0.5).sub(c.y.mul(0.5)), c.z).toConst(); };
const depthAt = (p: DepthPicture, at: Vec2) => textureLoad(p.map, ivec2(clamp(floor(at.mul(p.side)), vec2(0), vec2(p.side.sub(1)))), int(0)).r as unknown as Float;

export interface ShadeOptions {
  /** The ground's height by place, and what the clouds let through. */
  ground: (xz: Vec2) => Float;
  cloud: (xz: Vec2) => Float;
  /** Side of the ground (m), centred on the origin. */
  side: number;
  /** Draw what casts shade, as `eye` sees it: into the target that is bound. `whole`: the picture of the whole wood. */
  casters: (eye: THREE.OrthographicCamera, whole: boolean) => void;
}

export function createShade(renderer: THREE.WebGPURenderer, o: ShadeOptions) {
  const near = depthPicture(renderer, NEAR, 2048, 260, "near"), far = depthPicture(renderer, o.side * 0.6, 2048, 440, "far");
  const target = (size: number, name: string) => {
    const t = new THREE.RenderTarget(size, size, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, samples: 0 });
    t.texture.colorSpace = THREE.NoColorSpace;
    t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter;
    t.texture.name = `grove-ground-light-${name}`;
    return t;
  };
  const FAR_SIZE = 1024;
  let laid = 1536, every = 2;
  const nearGround = target(laid, "near"), farGround = target(FAR_SIZE, "far");
  const middle = uniform(new THREE.Vector2());

  /**
   * How much of the sun's disc is seen from a place. First how far off what hides it is, then as wide a look as the sun
   * is from there: a twig close by draws a line, a crown high up only a dapple. `stray`: how far beside the place to look
   * (dots of the picture).
   */
  const discAt = (p: DepthPicture, at: Vec3, first: number, then: number, slack: number, stray?: Vec2): Float => {
    const there = placeIn(p, at), here = stray ? vec3(there.xy.add(stray.div(p.side)), there.z).toConst() : there, perM = 0.5 / p.half, long = 2 * p.away - 1, texel = float(2 * p.half).div(p.side);
    const reach = max(float(0.3), texel.mul(1.5)).mul(perM).toConst(), hidden = float(0).toVar(), off = float(0).toVar();
    for (const [x, y] of spiral(first)) {
      const d = depthAt(p, here.xy.add(vec2(x, y).mul(reach))).sub(here.z).mul(long), is = step(slack, d);
      hidden.addAssign(is);
      off.addAssign(is.mul(d));
    }
    const wide = clamp(off.div(max(hidden, 1)).mul(SUN_WIDTH), texel.mul(0.8), max(float(0.42), texel.mul(1.5))).mul(perM).toConst();
    const free = float(1).toVar();
    If(hidden.greaterThan(0.5), () => {
      const sum = float(0).toVar();
      for (const [x, y] of spiral(then)) sum.addAssign(step(depthAt(p, here.xy.add(vec2(x, y).mul(wide))).sub(here.z).mul(long), slack));
      free.assign(sum.div(then));
    });
    return free as unknown as Float;
  };

  const layOut = (t: THREE.RenderTarget, colour: Vec3) => {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
    mat.fragmentNode = vec4(colour, 1);
    const quad = new THREE.QuadMesh(mat);
    return {
      draw() {
        const before = renderer.getRenderTarget();
        renderer.setRenderTarget(t);
        quad.render(renderer);
        renderer.setRenderTarget(before);
      },
      dispose() { mat.dispose(); t.dispose(); },
    };
  };
  /** (The pond's light is wanted on the water, not on its bed.) */
  const surface = (xz: Vec2) => vec3(xz.x, max(o.ground(xz), 0).add(0.03), xz.y);
  // The whole wood's light: red past trees and clouds, green past clouds alone, blue past clouds and what stands far off.
  const farMap = texture(farGround.texture);
  const nearLaid = layOut(nearGround, Fn(() => {
    const xz = uv().sub(0.5).mul(2 * NEAR).add(middle).toConst();
    return vec3(discAt(near, surface(xz), 8, 16, 0.06).mul(farMap.sample(xz.div(o.side).add(0.5)).level(float(0)).b), 0, 0);
  })());
  const farLaid = layOut(farGround, Fn(() => {
    const xz = uv().sub(0.5).mul(o.side).toConst(), cloud = o.cloud(xz).toConst();
    return vec3(discAt(far, surface(xz), 6, 14, 0.4).mul(cloud), cloud, discAt(far, surface(xz), 4, 10, FAR_OFF).mul(cloud));
  })());

  const nearMap = texture(nearGround.texture);
  const farAt = (xz: Vec2) => farMap.sample(clamp(xz.div(o.side).add(0.5), 0.001, 0.999)).level(float(0));
  /** 1 well inside the walker's square, 0 out of it. */
  const inside = (xz: Vec2) => { const d = abs(xz.sub(middle)); return float(1).sub(smoothstep(NEAR - 6, NEAR - 1, max(d.x, d.y))); };

  /** Where each dot on the screen looks beside its place, another way each frame: over a few frames the picture's own squares are gone from a broad leaf. */
  const beat = uniform(0);
  const stray = () => { const dot = screenCoordinate.xy.add(beat); return vec2(interleavedGradientNoise(dot), interleavedGradientNoise(dot.add(vec2(47, 17)))).sub(0.5).mul(1.6).toConst() as unknown as Vec2; };

  const sun = new THREE.Vector3(), drawnFor = new THREE.Vector3(0, -1, 0), at = new THREE.Vector3(), ahead = new THREE.Vector3();
  let frame = 0, asked = 3;
  /** The last frame drew the whole wood; the near picture is owed. */
  let turn = false, waits = false;
  return {
    /** How much of the sun reaches the ground at a place: past leaves, stones and clouds. */
    onGround(xz: Vec2): Float {
      return mix(farAt(xz).r, nearMap.sample(clamp(xz.sub(middle).div(2 * NEAR).add(0.5), 0.001, 0.999)).level(float(0)).r, inside(xz)) as unknown as Float;
    },
    /** What the clouds alone let through. */
    cloudAt: (xz: Vec2) => farAt(xz).g as unknown as Float,
    /** How much of the sun the wood round the walker lets through to a place on a thing, its side turned as `normal`: all of it where that square ends. `broad`: for wide even faces (asked for by dot, not by corner). */
    onThing(place: Vec3, normal: Vec3, taps: number, broad = false): Float {
      return Fn(() => {
        const on = inside(vec2(place.x, place.z)).toConst(), out = float(1).toVar();
        If(on.greaterThan(0), () => { out.assign(mix(float(1), discAt(near, place.add(normal.mul(0.05)), Math.ceil(taps / 2), taps, 0.07, broad ? stray() : undefined), on)); });
        return out;
      })() as unknown as Float;
    },
    /** How much of the sun comes past the other trees and the clouds to a leaf: its own crown's shade the trees know themselves. (Little by little past a crown's width, or a wide willow is cut in two by the rule.) */
    onLeaf(place: Vec3): Float {
      const f = placeIn(far, place), wide = 1.1 / (2 * far.half);
      // (Called outside a shader function too, where nothing can be assigned: one sum, written out.)
      let out: Float = float(0);
      for (const [x, y] of spiral(5)) out = out.add(float(1).sub(smoothstep(OWN, 2.6 * OWN, depthAt(far, f.xy.add(vec2(x * wide, y * wide))).sub(f.z).mul(2 * far.away - 1))));
      return out.div(5).mul(farAt(vec2(place.x, place.z)).g) as unknown as Float;
    },
    /** What is left to say of a thing's light beside `onThing`: the clouds and what stands far off, and past the walker's square all the trees. */
    past: (xz: Vec2) => { const f = farAt(xz).toConst(); return mix(f.r, f.b, inside(xz)) as unknown as Float; },
    /** One plain look toward the sun from a place in the air: for the many steps of a beam. */
    inAir(place: Vec3): Float {
      const n = placeIn(near, place), f = placeIn(far, place), here = step(max(abs(place.x.sub(middle.x)), abs(place.z.sub(middle.y))), NEAR - 1);
      // (A place high up is not over the ground it shades: it may stand outside the picture it is looked for in.)
      const held = here.mul(step(abs(n.x.sub(0.5)), 0.495)).mul(step(abs(n.y.sub(0.5)), 0.495));
      const a = step(depthAt(near, n.xy).sub(n.z).mul(2 * near.away - 1), 0.1), b = step(depthAt(far, f.xy).sub(f.z).mul(2 * far.away - 1), mix(float(0.5), float(FAR_OFF), held));
      return b.mul(mix(float(1), a, held)) as unknown as Float;
    },
    middle,
    /** The trees have changed: draw the whole wood again. */
    again() { asked = 3; },
    /** The near picture's side and that of the light laid out from it (dots), and every how many frames they are drawn. */
    use(o: { side: number; ground: number; every: number }) {
      every = o.every;
      near.resize(o.side); far.resize(Math.max(1536, o.side));
      if (o.ground !== laid) { laid = o.ground; nearGround.setSize(laid, laid); }
      asked = 3;
    },
    /** Before the frame is drawn, once the day has its sun. */
    update(camera: THREE.PerspectiveCamera, toward: THREE.Vector3) {
      sun.copy(toward);
      sun.y = Math.max(LOWEST, sun.y);
      sun.normalize();
      // The whole wood or what is near, never both in one frame: the trees keep one list of what is drawn for the sun, and the
      // second picture came out without them. So while the sun moves they take turns, each true to the sun it was drawn for.
      const moved = sun.dot(drawnFor) < Math.cos(0.0022), whole = (moved || asked > 0) && !turn;
      turn = whole;
      if (whole) {
        far.draw(sun, at.set(0, 6, 0), (eye) => o.casters(eye, true));
        drawnFor.copy(sun);
        farLaid.draw();
        asked = Math.max(0, asked - 1);
      } else if (frame % 16 === 7) farLaid.draw();
      camera.getWorldDirection(ahead);
      const flat = Math.hypot(ahead.x, ahead.z) || 1, cell = (2 * NEAR) / laid;
      const x = Math.round((camera.position.x + (ahead.x / flat) * BEFORE) / cell) * cell, z = Math.round((camera.position.z + (ahead.z / flat) * BEFORE) / cell) * cell;
      // (Every other frame at most: leaves stir no faster than that. But at once where the walker has gone or turned far.)
      if (!whole && (frame % every === 0 || moved || waits || Math.hypot(x - middle.value.x, z - middle.value.y) > 3)) {
        waits = false;
        near.draw(sun, at.set(x, camera.position.y, z), (eye) => o.casters(eye, false));
        middle.value.set(x, z);
        nearLaid.draw();
      } else if (whole) waits = true;
      frame++;
      beat.value = (frame * 5.588238) % 64;
    },
    /** For looking at them alone. */
    pictures: { near: nearGround.texture, far: farGround.texture },
    dispose() { near.dispose(); far.dispose(); nearLaid.dispose(); farLaid.dispose(); },
  };
}
export type Shade = ReturnType<typeof createShade>;
