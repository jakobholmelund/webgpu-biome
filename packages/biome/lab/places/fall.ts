// Water that falls: a sheet of it for each lip, laid out by the way water let go there would fall, so that it runs slowly
// over the edge and is drawn out into threads as it gains speed. At its foot there is foam on the pool, spray and drops.
// All of it is worked out from the time alone, on the graphics card.

import * as THREE from "three/webgpu";
import { Fn, abs, attribute, atan, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, dot, float, fract, length, max, mix, normalize, positionGeometry, positionWorld, pow, screenSize, sin, smoothstep, texture, varying, vec2, vec3, vec4 } from "three/tsl";
import type { Shade } from "../grove/shade.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

export interface Lip {
  /** The middle of its edge (m), and the height of the water it falls into. */
  x: number; y: number; z: number; foot: number;
  /** Which way it runs over (bearing: 0 toward +z), how fast (m/s), and how wide it is there and gets on the way down (m, m a second). */
  toward: number; speed: number; wide: number; opens: number;
  /** How much water there is: 1 a closed sheet, 0.3 a few threads. */
  much: number;
  /** The stream that brings it, from the edge upward: places on the water, and how wide it is drawn there (the banks cut it off where they rise out of it). */
  stream?: readonly { x: number; y: number; z: number; wide: number }[];
}
export interface FallOptions {
  shade: Shade;
  noise: THREE.Texture;
  time: Float;
  /** Toward the sun, its light and the sky's. */
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  air: (colour: Vec3, at: Vec3) => Vec3;
  lips: readonly Lip[];
}

const G = 9.81, TAU = Math.PI * 2;
/** How long before the edge the sheet begins (s), and how it is divided: across, and down. */
const RUN = 0.9, ACROSS = 14, DOWN = 44;
/** Each fall is this many sheets, one behind another. */
const SHEETS = 3;

export function createFalls(o: FallOptions) {
  const group = new THREE.Group(), flat = new THREE.Group(), done: { dispose(): void }[] = [];
  group.name = "place-fall";
  flat.name = "place-foam";
  const falls = o.lips.map((l) => ({ ...l, long: Math.sqrt((2 * (l.y - l.foot)) / G), dx: Math.sin(l.toward), dz: Math.cos(l.toward) }));
  /** What light water that is full of air gives back at a place: the sky's, the sun's, and more of it looked at against the sun. */
  const white = (at: Vec3, sunny: Float): Vec3 => {
    const look = normalize(at.sub(cameraPosition)), ahead = pow(max(dot(look, o.sun), 0), float(5));
    return o.shadeTint.mul(1.05).add(o.sunTint.mul(sunny).mul(ahead.mul(0.55).add(0.32))) as unknown as Vec3;
  };
  /** How much sun it stands in: light goes about in it, so no leaf's shade has an edge there. */
  const about = (at: Vec3): Float => ([[0, 0, 0], [0.34, 0.2, 0], [-0.31, 0.42, 0], [0.16, -0.5, 0], [-0.2, -0.28, 0], [0.04, 0.8, 0], [0.45, -0.75, 0]] as const).reduce<Float>((a, [x, y, z]) => a.add(o.shade.inAir(at.add(vec3(x, y, z)) as unknown as Vec3)) as unknown as Float, float(0) as unknown as Float).div(7) as unknown as Float;

  // ---- The sheets ----
  {
    const at: number[] = [], flow: number[] = [], kind: number[] = [], index: number[] = [];
    falls.forEach((l, no) => {
      for (let s = 0; s < SHEETS; s++) {
        const first = at.length / 3, back = s * 0.07, speed = l.speed * (1 + 0.09 * s), wide = l.wide * (1 - 0.16 * s);
        for (let j = 0; j <= DOWN; j++) {
          const t = -RUN + ((l.long + RUN + 0.03) * j) / DOWN, air = Math.max(0, t), w = wide + l.opens * air;
          // (Over the edge it bends down: the last stride before it is no longer flat.)
          const y = l.y - 0.5 * G * air * air + (t < 0 ? 0.05 * Math.min(1, -t / 0.4) : 0), out = speed * t - back;
          for (let i = 0; i <= ACROSS; i++) {
            const u = (i / ACROSS - 0.5) * w, bow = 0.12 * (1 - (2 * i / ACROSS - 1) ** 2);
            at.push(l.x + l.dx * (out + bow * air) + l.dz * u, y, l.z + l.dz * (out + bow * air) - l.dx * u);
            flow.push(u, t, i / ACROSS, l.long);
            kind.push(no * 0.37 + s * 0.219, l.much * (s ? 0.86 : 1));
            if (i && j) { const v = first + j * (ACROSS + 1) + i; index.push(v, v - 1, v - ACROSS - 2, v, v - ACROSS - 2, v - ACROSS - 1); }
          }
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute("flow", new THREE.Float32BufferAttribute(flow, 4));
    g.setAttribute("kind", new THREE.Float32BufferAttribute(kind, 2));
    g.setIndex(index);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    m.colorNode = Fn(() => {
      const place = positionWorld, f = attribute("flow", "vec4").toVar(), k = attribute("kind", "vec2"), t = f.y, u = f.x;
      // (Each bit of water keeps its place in the sheet as it falls: the picture runs with the time since the edge.)
      const run = t.sub(o.time), fallen = clamp(t.div(f.w), 0, 1);
      const broad = texture(o.noise, vec2(u.div(3.1).add(k.x), run.div(5.2).add(k.x.mul(3)))), threads = texture(o.noise, vec2(u.div(1.25).add(k.x.mul(1.7)), run.div(3.4).add(k.x))), fine = texture(o.noise, vec2(u.div(0.62).add(k.x.mul(2.3)), run.div(1.55).add(k.x.mul(5))));
      const water = broad.r.mul(0.5).add(broad.g.mul(0.3)).add(threads.g.mul(0.55)).add(threads.a.mul(0.35)).add(fine.a.mul(0.3)).add(fine.b.mul(0.24)).div(2.24);
      const side = texture(o.noise, vec2(k.x.mul(7), run.div(2.6))), rim = smoothstep(0.02, 0.26, f.z.add(side.g.sub(0.5).mul(0.3)).add(threads.a.sub(0.5).mul(0.1))).mul(smoothstep(0.02, 0.26, float(1).sub(f.z).add(side.a.sub(0.5).mul(0.3)).add(threads.b.sub(0.5).mul(0.08))));
      // Whole at the edge, in threads halfway down, in drops at the foot.
      const least = mix(float(0.32), float(0.53), fallen).add(float(1).sub(k.y).mul(0.24)), soft = mix(float(0.2), float(0.13), fallen);
      const there = smoothstep(least.sub(soft), least.add(soft), water).mul(rim).toVar();
      const foam = smoothstep(0.02, 0.5, t).mul(0.75).add(smoothstep(0.52, 0.72, water).mul(0.35)).clamp(0, 1);
      const sunny = about(place as unknown as Vec3).toVar();
      const clear = o.shadeTint.mul(vec3(0.24, 0.32, 0.26)).add(o.sunTint.mul(sunny).mul(0.1)), froth = white(place as unknown as Vec3, sunny).mul(water.mul(0.75).add(0.42)).mul(vec3(0.93, 0.98, 1));
      return vec4(o.air(mix(clear, froth, foam) as unknown as Vec3, place as unknown as Vec3), there.mul(mix(float(0.5), float(0.86), foam)).mul(smoothstep(-RUN, -RUN * 0.4, t)));
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 7;
    mesh.frustumCulled = false;
    group.add(mesh);
    done.push(g, m);
  }

  // ---- The stream above it: clear water over its stones, drawn out along its way, with a little foam on it. ----
  for (const l of falls) {
    const s = l.stream;
    if (!s || s.length < 2) continue;
    const ROWS = 8, at: number[] = [], flow: number[] = [], index: number[] = [];
    let far = 0;
    s.forEach((p, j) => {
      const a = s[Math.max(0, j - 1)], b = s[Math.min(s.length - 1, j + 1)], n = Math.hypot(b.x - a.x, b.z - a.z) || 1, sx = -(b.z - a.z) / n, sz = (b.x - a.x) / n;
      if (j) far += Math.hypot(p.x - a.x, p.z - a.z);
      for (let i = 0; i <= ROWS; i++) {
        const u = (i / ROWS - 0.5) * p.wide;
        at.push(p.x + sx * u, p.y, p.z + sz * u);
        flow.push(u, far, j / (s.length - 1), 2 * i / ROWS - 1);
        if (i && j) { const v = j * (ROWS + 1) + i; index.push(v, v - 1, v - ROWS - 2, v, v - ROWS - 2, v - ROWS - 1); }
      }
    });
    const g = new THREE.BufferGeometry(), m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute("flow", new THREE.Float32BufferAttribute(flow, 4));
    g.setIndex(index);
    m.colorNode = Fn(() => {
      const place = positionWorld, f = attribute("flow", "vec4"), run = f.y.add(o.time.mul(l.speed)), look = normalize(cameraPosition.sub(place));
      const long = texture(o.noise, vec2(f.x.div(2.6), run.div(11))), small = texture(o.noise, vec2(f.x.div(1.4).add(0.4), run.div(6.5))), fine = texture(o.noise, vec2(f.x.div(0.9), run.div(3.4).add(0.7)));
      const n = normalize(vec3(small.g.sub(0.5).mul(0.7).add(fine.a.sub(0.5).mul(0.5)), 1, small.b.sub(0.5).mul(0.5).add(fine.b.sub(0.5).mul(0.35)))).toVar();
      const sunny = o.shade.onGround(vec2(place.x, place.z) as unknown as THREE.Node<"vec2">).toVar(), back = pow(float(1).sub(clamp(dot(n, look), 0, 1)), float(5)).mul(0.96).add(0.04).toVar();
      const glint = pow(max(dot(n, normalize(look.add(o.sun))), 0), float(260)).mul(sunny).mul(3.2);
      // (Foam in lines along its way, more of it where it gathers before the edge.)
      const froth = smoothstep(0.52, 0.92, long.g.mul(0.5).add(small.g.mul(0.35)).add(small.a.mul(0.25)).add(smoothstep(2.4, 0, f.y).mul(0.14))).mul(0.6).toVar();
      const deep = o.shadeTint.mul(vec3(0.1, 0.13, 0.09)).add(o.sunTint.mul(sunny).mul(vec3(0.05, 0.06, 0.035)));
      const colour = mix(deep.add(o.shadeTint.mul(back.mul(1.5))), white(place as unknown as Vec3, sunny).mul(0.8), froth).add(o.sunTint.mul(glint));
      return vec4(o.air(colour as unknown as Vec3, place as unknown as Vec3), clamp(float(0.42).add(back.mul(0.6)).add(froth.mul(0.5)).add(glint), 0, 0.95).mul(smoothstep(1, 0.8, f.z)).mul(smoothstep(1, 0.62, abs(f.w))));
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 6;
    mesh.name = "place-stream";
    group.add(mesh);
    done.push(g, m);
  }

  const foot = (l: (typeof falls)[number]) => ({ x: l.x + l.dx * l.speed * l.long, z: l.z + l.dz * l.speed * l.long, r: 0.5 * (l.wide + l.opens * l.long) });

  // ---- Foam: it boils up where the water comes down, and runs out over the pool. ----
  for (const l of falls) {
    const { x, z, r } = foot(l), reach = r + 2.6 * Math.sqrt(l.much), g = new THREE.PlaneGeometry(2 * reach, 2 * reach).rotateX(-Math.PI / 2), m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    m.colorNode = Fn(() => {
      const place = positionWorld, d = vec2(place.x.sub(x), place.z.sub(z)), long = vec2(d.x.mul(l.dz).sub(d.y.mul(l.dx)), d.x.mul(l.dx).add(d.y.mul(l.dz)));
      // (From a line as wide as the fall, not from a point.)
      const off = vec2(long.x.sub(clamp(long.x, -r, r)), long.y), far = length(off).toVar(), out = far.div(reach - r), way = atan(off.y, off.x.add(1e-4));
      const wave = o.time.mul(0.42), web = texture(o.noise, vec2(place.x.div(2.3), place.z.div(2.3)).sub(off.div(far.add(0.4)).mul(fract(wave.mul(0.5))).mul(0.5))), run = texture(o.noise, vec2(way.div(TAU).mul(2), far.mul(0.34).sub(wave.mul(0.62)))), boil = texture(o.noise, vec2(place.x.div(0.9).add(o.time.mul(0.37)), place.z.div(0.9).sub(o.time.mul(0.29))));
      const much = run.g.mul(0.5).add(web.a.mul(0.3)).add(boil.a.mul(0.3)).add(web.g.mul(0.2)).div(1.3), here = smoothstep(out.mul(0.62).add(0.16), out.mul(0.62).add(0.5), much).mul(float(1).sub(smoothstep(0.5, 1, out)));
      const sunny = o.shade.onGround(vec2(place.x, place.z) as unknown as THREE.Node<"vec2">);
      return vec4(o.air(white(place as unknown as Vec3, sunny).mul(0.86), place as unknown as Vec3), here.mul(0.82 * Math.min(1, 0.4 + l.much)));
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, l.foot + 0.012, z);
    mesh.renderOrder = 6;
    flat.add(mesh);
    done.push(g, m);
  }

  // ---- Spray and drops ----
  const strewn = (count: number, name: string, material: THREE.MeshBasicNodeMaterial, order: number) => {
    const g = new THREE.InstancedBufferGeometry(), plain = new THREE.PlaneGeometry(2, 2), seeds = new Float32Array(count * 4), homes = new Float32Array(count * 4);
    g.setAttribute("position", plain.getAttribute("position"));
    g.setIndex(plain.index);
    let k = 1 + order * 977;
    const roll = () => { k = (k * 16807) % 2147483647; return (k - 1) / 2147483646; }, all = falls.reduce((a, l) => a + l.much * l.wide, 0);
    for (let i = 0; i < count; i++) {
      let left = roll() * all, l = falls[0];
      for (const q of falls) { l = q; if ((left -= q.much * q.wide) < 0) break; }
      const { x, z, r } = foot(l), u = (roll() * 2 - 1) * r;
      homes.set([x + l.dz * u, l.foot, z - l.dx * u, l.toward], i * 4);
      seeds.set([roll(), roll(), roll(), roll()], i * 4);
    }
    g.setAttribute("home", new THREE.InstancedBufferAttribute(homes, 4));
    g.setAttribute("seed", new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = count;
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `place-${name}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
    done.push(g, plain, material);
  };
  const home = attribute("home", "vec4") as unknown as THREE.Node<"vec4">, seed = attribute("seed", "vec4") as unknown as THREE.Node<"vec4">;
  {
    // Spray: puffs that rise off the foot and are gone.
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }), life = seed.w.mul(1.6).add(2.2), age = fract(o.time.div(life).add(seed.x));
    const way = home.w.add(seed.y.sub(0.5).mul(4.6)), go = age.mul(seed.z.mul(0.9).add(0.5)), place = vec3(home.x.add(sin(way).mul(go)), home.y.add(0.12).add(age.mul(seed.y.mul(0.8).add(0.55))), home.z.add(cos(way).mul(go)));
    const size = age.mul(0.95).add(0.32).mul(seed.z.mul(0.5).add(0.75)), seen = cameraViewMatrix.mul(vec4(place, 1));
    m.vertexNode = cameraProjectionMatrix.mul(vec4(seen.xy.add(positionGeometry.xy.mul(size)), seen.z, 1));
    const lit = varying(white(place as unknown as Vec3, o.shade.inAir(place as unknown as Vec3)), "vSprayLight"), thick = varying(smoothstep(0, 0.16, age).mul(pow(float(1).sub(age), 1.5)).mul(0.26), "vSprayThick"), turn = varying(seed.x.mul(7), "vSprayTurn");
    const d = length(positionGeometry.xy), puff = texture(o.noise, positionGeometry.xy.mul(0.16).add(turn).add(vec2(0, o.time.mul(-0.03)))).g;
    m.colorNode = vec4(lit.mul(0.92), thick.mul(pow(clamp(float(1).sub(d), 0, 1), 1.3)).mul(puff.mul(1.3).add(0.3)));
    strewn(64, "spray", m, 8);
  }
  {
    // Drops: thrown up and out, and down again.
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }), life = seed.w.mul(0.32).add(0.34), age = fract(o.time.div(life).add(seed.x)).mul(life), no = fract(seed.y.add(sin(o.time.div(life).add(seed.x).floor().mul(12.99)).mul(43.76)));
    const way = home.w.add(no.sub(0.5).mul(5.2)), out = seed.z.mul(1.3).add(0.35).mul(age), place = vec3(home.x.add(sin(way).mul(out)), home.y.add(0.03).add(life.mul(G / 2).mul(age)).sub(age.mul(age).mul(G / 2)), home.z.add(cos(way).mul(out)));
    const seen = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(place, 1))).toVar(), own = seed.y.mul(0.008).add(0.005), least = seen.w.mul(2).div(screenSize.y), reach = max(own, least);
    m.vertexNode = vec4(seen.xy.add(positionGeometry.xy.mul(vec2(reach.mul(screenSize.y).div(screenSize.x), reach))), seen.z, seen.w);
    const lit = varying(white(place as unknown as Vec3, o.shade.inAir(place as unknown as Vec3)), "vDropLight"), thin = varying(clamp(own.div(reach).mul(1.4), 0.1, 1), "vDropThin");
    m.colorNode = vec4(lit.mul(1.1), thin.mul(pow(clamp(float(1).sub(length(positionGeometry.xy)), 0, 1), 0.8)));
    strewn(420, "drops", m, 9);
  }
  return { object: group, flat, dispose() { for (const d of done) d.dispose(); } };
}
