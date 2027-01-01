// What moves in the grove beside leaves: motes that light up where a beam falls, fireflies once the sun is down,
// butterflies over the meadow by day, swallows over the pond, and rings where a fish has risen. All of it is worked out
// from the time alone, on the graphics card: nothing is kept from one frame to the next.

import * as THREE from "three/webgpu";
import { atan, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, cross, dot, float, floor, fract, length, max, mix, mod, normalize, positionGeometry, pow, screenSize, sin, smoothstep, uniform, varying, vec2, vec3, vec4 } from "three/tsl";
import type { lightAtHour } from "./hours.ts";
import type { Shade } from "./shade.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

export interface LifeOptions {
  shade: Shade;
  ground: (xz: Vec2) => Float;
  /** Toward the sun. */
  sun: THREE.Vector3;
  /** Where the wind blows to (x, z), and how fast. */
  wind: THREE.Vector3;
  time: THREE.Node<"float">;
  /** Meadow for the butterflies, and the wood's edge for the fireflies: places (x, z). None of them, none of those. */
  meadow: readonly (readonly [number, number])[];
  edge: readonly (readonly [number, number])[];
  /** Swallows over the pond (yes). */
  swallows?: boolean;
}

/** Numbers that look like chance, the same each time. */
const chance = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

const TAU = Math.PI * 2;

/** Places where a fish rises, one after another: rings of ripples for the pond. Their slope (x, z) at a place on the water. */
export function rings(xz: Vec2, time: Float): Vec2 {
  let sum: Vec2 = vec2(0, 0);
  for (const [every, at, wide] of [[11, 0, 1], [17, 6.3, 0.8], [23, 13.1, 1.15]] as const) {
    const t = time.add(at).div(every), no = floor(t), age = fract(t).mul(every);
    // (Where: another place each time, in the long middle of the pond.)
    const cx = fract(sin(no.mul(12.99).add(at)).mul(437.58)).sub(0.5).mul(38), cz = fract(sin(no.mul(78.23).add(at)).mul(269.5)).sub(0.5).mul(15).sub(4);
    const d = xz.sub(vec2(cx, cz)), far = max(length(d), 0.02), front = age.mul(0.62);
    const wave = sin(far.sub(front).mul(TAU / 0.34)).mul(smoothstep(front.sub(1.3), front.sub(0.25), far)).mul(float(1).sub(smoothstep(front.sub(0.1), front.add(0.05), far)));
    sum = sum.add(d.div(far).mul(wave.mul(wide).mul(float(1).sub(smoothstep(1, 6.5, age))).div(far.mul(0.35).add(1))));
  }
  return sum;
}

export function createLife(o: LifeOptions) {
  const group = new THREE.Group(), done: (() => void)[] = [];
  group.name = "grove-life";
  const sun = uniform(o.sun), sunTint = uniform(new THREE.Vector3()), shadeTint = uniform(new THREE.Vector3());
  const motesOn = uniform(1), sparksOn = uniform(0);

  /** One picture drawn many times: `seeds` holds four numbers for each. */
  const many = (geometry: THREE.BufferGeometry, seeds: Float32Array, material: THREE.MeshBasicNodeMaterial, name: string) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", geometry.getAttribute("position"));
    if (geometry.index) g.setIndex(geometry.index);
    g.setAttribute("seed", new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = seeds.length / 4;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.name = `grove-${name}`;
    group.add(mesh);
    done.push(() => { g.dispose(); geometry.dispose(); material.dispose(); });
    return mesh;
  };
  const seedsOf = (n: number, seed: number, each?: (i: number, r: () => number) => readonly [number, number, number, number]) => {
    const r = chance(seed), out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) out.set(each ? each(i, r) : [r(), r(), r(), r()], i * 4);
    return out;
  };
  const seed = attribute("seed", "vec4") as unknown as THREE.Node<"vec4">;
  const square = () => new THREE.PlaneGeometry(2, 2);
  const lens = uniform(1);
  /** A round spot of light at a place, `size` metres across, but never less than `dots` of the screen's. */
  const spot = (centre: Vec3, size: Float, dots: number) => {
    const seen = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(centre, 1))).toVar();
    const least = seen.w.mul(dots).div(screenSize.y), reach = max(size.mul(lens).mul(0.5), least);
    return { at: vec4(seen.xy.add(positionGeometry.xy.mul(vec2(reach.mul(screenSize.y).div(screenSize.x), reach))), seen.z, seen.w), thin: size.mul(lens).mul(0.5).div(reach) };
  };
  const light = () => { const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }); m.toneMapped = false; return m; };
  const round = () => { const d = length(positionGeometry.xy); return pow(clamp(float(1).sub(d), 0, 1), 1.6); };

  // ---- Motes: seeds, dust and small flies in a box that goes along with the walker, each lit when the sun finds it. ----
  {
    const BOX = 22, m = light(), t = o.time;
    const sway = vec3(sin(t.mul(seed.w.mul(0.5).add(0.3)).add(seed.x.mul(TAU))), sin(t.mul(seed.x.mul(0.6).add(0.35)).add(seed.y.mul(TAU))).mul(0.6), cos(t.mul(seed.y.mul(0.5).add(0.3)).add(seed.z.mul(TAU)))).mul(0.42);
    const drift = vec3(o.wind.x, 0.02, o.wind.y).mul(t.mul(o.wind.z * 0.085)).add(sway);
    const corner = cameraPosition.sub(BOX / 2);
    const place = varying(mod(seed.xyz.mul(BOX).add(drift).sub(corner), BOX).add(corner), "vMotePlace");
    const over = place.y.sub(o.ground(vec2(place.x, place.z)));
    const way = place.sub(cameraPosition), far = length(way), ahead = max(dot(way.div(far), sun), 0);
    const g = float(0.1).add(pow(ahead, float(6)).mul(1.6));
    const near = smoothstep(0.5, 1.6, far).mul(float(1).sub(smoothstep(BOX * 0.32, BOX * 0.5, far))).mul(smoothstep(0.02, 0.4, over));
    const s = spot(place, mix(float(0.006), float(0.017), seed.w.mul(seed.w)), 2.2);
    m.vertexNode = s.at;
    const glow = varying(sunTint.mul(o.shade.inAir(place)).mul(g).mul(near).mul(clamp(s.thin.mul(s.thin).mul(3), 0.12, 1)).mul(motesOn).mul(2.1), "vMoteGlow");
    m.colorNode = vec4(glow.mul(round()), 1);
    many(square(), seedsOf(1500, 71), m, "motes").renderOrder = 20;
  }

  // ---- Fireflies: low along the wood's edge, each with its own slow beat. ----
  if (o.edge.length) {
    const m = light(), t = o.time.mul(0.42), r = seed.z.mul(TAU);
    const roam = vec3(sin(t.mul(0.61).add(r)).add(sin(t.mul(1.37).add(r.mul(2.3))).mul(0.4)), sin(t.mul(0.83).add(r.mul(1.7))).mul(0.32), cos(t.mul(0.53).add(r.mul(1.3))).add(cos(t.mul(1.21).add(r)).mul(0.4))).mul(1.7);
    const xz = vec2(seed.x.add(roam.x), seed.y.add(roam.z));
    const place = varying(vec3(xz.x, max(o.ground(xz), 0).add(0.75).add(seed.w.mul(1.1)).add(roam.y), xz.y), "vSparkPlace");
    const beat = fract(o.time.mul(seed.w.mul(0.09).add(0.16)).add(seed.z)), on = smoothstep(0, 0.1, beat).mul(float(1).sub(smoothstep(0.2, 0.52, beat)));
    const s = spot(place, float(0.17), 3.4), out = varying(on.mul(sparksOn).mul(clamp(s.thin.mul(1.6), 0.25, 1)), "vSparkOn");
    m.vertexNode = s.at;
    const d = length(positionGeometry.xy), core = pow(clamp(float(1).sub(d.mul(3.2)), 0, 1), 1.2);
    m.colorNode = vec4(vec3(0.62, 1, 0.16).mul(round().mul(round()).mul(0.55)).add(vec3(2.6, 3.4, 1.2).mul(core)).mul(out), 1);
    const r0 = chance(29);
    many(square(), seedsOf(190, 29, (i) => { const [x, z] = o.edge[(i * 7) % o.edge.length]; return [x + (r0() - 0.5) * 5, z + (r0() - 0.5) * 5, r0(), r0()]; }), m, "fireflies").renderOrder = 21;
  }

  /** A pair of wings, folded up and down about its length (z): x is out along a wing. */
  const wings = (points: readonly (readonly [number, number])[], body: number) => {
    const p: number[] = [];
    for (const side of [-1, 1]) for (let i = 1; i + 1 < points.length; i++) for (const [x, z] of side < 0 ? [points[0], points[i + 1], points[i]] : [points[0], points[i], points[i + 1]]) p.push(side * (x + body), 0, z);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    return g;
  };
  /** A thing with wings at `place`, flying toward `way`: each corner's place, and the way its wing faces. */
  const winged = (place: Vec3, way: Vec3, lift: Float, size: Float) => {
    const ahead = normalize(way), side = normalize(cross(vec3(0, 1, 0), ahead)), up = cross(ahead, side), p = positionGeometry;
    const out = p.x.abs(), which = p.x.sign(), c = cos(lift), s = sin(lift);
    const wing = side.mul(which.mul(c)).add(up.mul(s));
    return { at: place.add(wing.mul(out.mul(size))).add(ahead.mul(p.z.mul(size))), normal: normalize(cross(ahead, wing).mul(which)) };
  };

  // ---- Butterflies: each keeps to its own patch of the meadow, and flies as if it could not make up its mind. ----
  if (o.meadow.length) {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false }), t = o.time.add(seed.z.mul(97));
    const path = (q: Float): Vec3 => {
      const a = q.mul(0.31), x = seed.x.add(sin(a).mul(3.4)).add(sin(a.mul(2.7).add(1)).mul(1.3)), z = seed.y.add(cos(a.mul(0.83)).mul(3.1)).add(cos(a.mul(3.1)).mul(1.1));
      const y = max(o.ground(vec2(x, z)), 0).add(0.72).add(sin(q.mul(0.9)).mul(0.2)).add(sin(q.mul(5.3)).mul(0.07));
      return vec3(x, y, z);
    };
    const here = path(t), next = path(t.add(0.12));
    // (A few quick beats, then a glide.)
    const beat = sin(o.time.mul(seed.z.mul(9).add(34)).add(seed.w.mul(TAU))), glide = smoothstep(0.25, 0.75, sin(t.mul(1.9)).mul(0.5).add(0.5));
    const w = winged(here, next.sub(here), mix(beat.mul(0.95).add(0.35), float(0.5), glide.mul(0.7)), float(0.034));
    m.positionNode = w.at;
    const kind = seed.w, own = mix(mix(vec3(0.82, 0.84, 0.74), vec3(0.86, 0.76, 0.12), smoothstep(0.32, 0.34, kind)), mix(vec3(0.2, 0.34, 0.78), vec3(0.72, 0.24, 0.05), smoothstep(0.8, 0.82, kind)), smoothstep(0.6, 0.62, kind));
    const edge = smoothstep(0.62, 0.98, varying(positionGeometry.x.abs(), "vWingOut")), n = varying(w.normal, "vWingUp");
    const lit = varying(o.shade.onGround(vec2(here.x, here.z)), "vButterflySun");
    const through = max(dot(n, sun), 0).mul(0.62).add(max(dot(n, sun).negate(), 0).mul(0.45)).add(0.22);
    // (Near by a wing is no blank: veins from its root, a dark tip and a spot on the white and the yellow ones, and the body between.)
    const at = varying(vec2(positionGeometry.x.abs(), positionGeometry.z), "vWingAt"), pale = smoothstep(0.6, 0.62, kind).oneMinus();
    const vein = smoothstep(0.82, 1, cos(atan(at.y, at.x).mul(13)).abs()).mul(smoothstep(0.15, 0.5, at.length())).mul(0.2);
    const tip = smoothstep(0.98, 1.16, at.x.add(at.y.mul(0.35))).max(smoothstep(0.06, 0.1, at.sub(vec2(0.62, 0.44)).length()).oneMinus()).mul(pale).mul(0.8);
    const marks = mix(float(0.12), vein.oneMinus().mul(tip.oneMinus()), smoothstep(0.05, 0.13, at.x));
    m.colorNode = vec4(own.mul(marks).mul(mix(float(1), float(0.34), edge.mul(smoothstep(0.32, 0.34, kind).mul(0.6).add(0.25)))).mul(shadeTint.mul(0.75).add(sunTint.mul(lit).mul(through))), 1);
    const r = chance(53);
    const mesh = many(wings([[0, 0.42], [0.42, 0.98], [0.98, 0.74], [0.86, 0.16], [0.34, -0.02], [0.72, -0.34], [0.5, -0.86], [0.1, -0.52]], 0.03), seedsOf(34, 53, (i) => { const [x, z] = o.meadow[(i * 11) % o.meadow.length]; return [x, z, r(), r()]; }), m, "butterflies");
    mesh.renderOrder = 1;
  }

  // ---- Swallows: wide, fast rounds over the water, low and up again. ----
  if (o.swallows !== false) {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false }), t = o.time.mul(seed.w.mul(0.16).add(0.92)).add(seed.z.mul(140));
    const path = (q: Float): Vec3 => {
      const a = q.mul(0.36), x = sin(a).mul(seed.x.mul(14).add(25)).add(sin(a.mul(2.3).add(seed.y.mul(6))).mul(7)), z = cos(a.mul(1.17).add(seed.y.mul(TAU))).mul(seed.y.mul(9).add(15)).add(sin(a.mul(3.1)).mul(4)).sub(5);
      return vec3(x, sin(a.mul(1.9).add(seed.x.mul(TAU))).mul(4.6).add(sin(a.mul(4.3)).mul(1.2)).add(9.5).add(seed.z.mul(5)), z);
    };
    const here = path(t), next = path(t.add(0.08)), after = path(t.add(0.5));
    const turn = clamp(dot(cross(normalize(next.sub(here)), normalize(after.sub(next))), vec3(0, 1, 0)).mul(2.4), -1, 1);
    const flap = smoothstep(-0.1, 0.5, sin(t.mul(1.3).add(seed.x.mul(9)))), beat = sin(o.time.mul(46).add(seed.y.mul(TAU))).mul(0.62).mul(flap).add(0.1);
    // (Into a turn it leans: one wing up, the other down.)
    const w = winged(here, next.sub(here), beat.add(turn.mul(positionGeometry.x.sign()).mul(0.8)), float(0.17));
    m.positionNode = w.at;
    const below = smoothstep(-0.1, 0.1, varying(dot(w.normal, normalize(cameraPosition.sub(here))).mul(w.normal.y.sign()).mul(cameraPosition.y.sub(here.y).sign()), "vSwallowBack"));
    m.colorNode = vec4(mix(vec3(0.05, 0.055, 0.085), vec3(0.22, 0.2, 0.18), below.mul(0.5)).mul(shadeTint.mul(1.1).add(sunTint.mul(0.5))), 1);
    many(wings([[0, 0.55], [0.18, 0.42], [0.62, 0.34], [1.06, -0.32], [0.52, 0.02], [0.14, -0.1], [0.12, -0.78], [0, -0.42]], 0), seedsOf(9, 97), m, "swallows").renderOrder = 1;
  }

  return {
    group,
    update(hour: ReturnType<typeof lightAtHour>, camera: THREE.PerspectiveCamera) {
      lens.value = camera.projectionMatrix.elements[5];
      sunTint.value.set(...hour.sun);
      shadeTint.value.set(...hour.shade);
      sparksOn.value = hour.sparks;
      motesOn.value = Math.min(1, hour.beams * 1.4 + 0.25);
      // (Butterflies fly from April to the first cold nights of October; the swallows are here from late April to late September.)
      const { date } = hour.season, flies = date > 95 && date < 275, back = date > 112 && date < 268;
      for (const c of group.children) c.visible = c.name === "grove-fireflies" ? hour.sparks > 0.01 : c.name === "grove-motes" ? hour.degrees > -1 : (c.name === "grove-swallows" ? back && hour.degrees > -2 : flies && hour.degrees > 5);
    },
    dispose() { for (const d of done) d(); },
  };
}
