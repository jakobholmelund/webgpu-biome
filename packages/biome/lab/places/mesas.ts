// Mesas and buttes on a desert's skyline: flat-topped rock in level beds, its walls fluted and streaked, on a skirt of what
// has come down from them. Each is one closed mesh; the beds, the streaks and the cracks are drawn by place.

import * as THREE from "three/webgpu";
import { Fn, attribute, clamp, dot, float, floor, fract, max, mix, normalize, positionWorld, sin, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import type { Skyline, SkylineOptions } from "./make.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

export interface Mesa {
  x: number; z: number;
  /** Half its length and half its width across the top (m), and how far round it is turned (radians). */
  long: number; wide: number; turn: number;
  /** How high its top stands over its foot (m), and how much of that is the sheer wall (0.55). */
  high: number;
  wall?: number;
  seed: number;
}

const ROUND = 288, SKIRT = 9, WALL = 34, TOP = 4;
const hash = (i: number, k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Smooth noise along a closed line: `at` 0..1 round it, `n` bumps on it, -1..1. */
const round1 = (at: number, n: number, k: number) => {
  const p = (((at % 1) + 1) % 1) * n, i = Math.floor(p), f = p - i, t = f * f * (3 - 2 * f);
  return (hash(i % n, k) * (1 - t) + hash((i + 1) % n, k) * t) * 2 - 1;
};

function shapeOf(m: Mesa, footAt: (x: number, z: number) => number): THREE.BufferGeometry {
  const rows = SKIRT + WALL + TOP, at = new Float32Array((ROUND + 1) * rows * 3), wall = new Float32Array((ROUND + 1) * rows), index: number[] = [];
  const share = m.wall ?? 0.55, skirt = m.high * (1 - share), base = Math.min(...Array.from({ length: 12 }, (_, i) => footAt(m.x + Math.cos(i * 0.5236) * m.long, m.z + Math.sin(i * 0.5236) * m.long))) - 3;
  // Where the beds stand out and where they are worn back, the same all the way round.
  const beds = Array.from({ length: WALL }, (_, j) => 0.6 * (hash(Math.floor(j / 3), m.seed + 5) - 0.5) + 0.4 * (hash(j, m.seed + 6) - 0.5));
  for (let i = 0; i <= ROUND; i++) {
    const u = (i % ROUND) / ROUND, a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), p = 3.2;
    // (Nearer a box with worn corners than an ellipse, with bays and spurs.)
    const box = (Math.abs(c / m.long) ** p + Math.abs(s / m.wide) ** p) ** (-1 / p);
    const outline = box * (1 + 0.13 * round1(u, 7, m.seed) + 0.07 * round1(u, 17, m.seed + 1)), short = Math.min(m.long, m.wide);
    const flute = (0.055 * Math.abs(round1(u, 41, m.seed + 2)) + 0.03 * Math.abs(round1(u, 97, m.seed + 3))) * short;
    for (let j = 0; j < rows; j++) {
      let r: number, y: number, steep = 0;
      if (j < SKIRT) {
        // The skirt: steepest under the wall, its gullies deeper lower down.
        const t = j / SKIRT, out = skirt * 1.75 * (1 - t) ** 1.35;
        r = outline + out + (1 - t) * 0.05 * short * round1(u, 23, m.seed + 4) * 2 * t; y = skirt * t;
      } else if (j < SKIRT + WALL) {
        const t = (j - SKIRT) / (WALL - 1);
        steep = 1;
        // The wall leans back a little, a bed at a time; its flutes run up all of it and are worn away at the very top.
        r = outline - short * 0.09 * t - flute * (1 - 0.45 * t ** 6) + beds[j - SKIRT] * short * 0.05 - (t > 0.97 ? short * 0.015 : 0);
        y = skirt + (m.high - skirt) * t * (1 + 0.035 * round1(u, 11, m.seed + 8) * t);
      } else {
        const t = (j - SKIRT - WALL + 1) / TOP;
        r = (outline - short * 0.12) * (1 - t); y = m.high * (1 + 0.012 * Math.sin(t * 7)) + (m.high - skirt) * 0.035 * round1(u, 11, m.seed + 8) * (1 - t);
      }
      const x = c * r, z = s * r, cs = Math.cos(m.turn), sn = Math.sin(m.turn), k = j * (ROUND + 1) + i;
      at.set([m.x + x * cs - z * sn, base + y, m.z + x * sn + z * cs], k * 3);
      wall[k] = steep;
      if (i && j) index.push(k, k - ROUND - 2, k - 1, k, k - ROUND - 1, k - ROUND - 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(at, 3));
  g.setAttribute("wall", new THREE.BufferAttribute(wall, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  // (The first and the last line stand in one place and must shine alike.)
  const n = g.getAttribute("normal") as THREE.BufferAttribute, v = new THREE.Vector3();
  for (let j = 0; j < rows; j++) {
    const a = j * (ROUND + 1), b = a + ROUND;
    v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}

/** Linear colours of the beds, from the foot of the wall up. */
const BEDS: readonly (readonly [number, number, number])[] = [[0.27, 0.075, 0.034], [0.36, 0.115, 0.048], [0.2, 0.055, 0.03], [0.42, 0.16, 0.07], [0.31, 0.09, 0.04], [0.48, 0.225, 0.115]];

export function createMesas(o: SkylineOptions, mesas: readonly Mesa[], footAt: (x: number, z: number) => number, sand: readonly [number, number, number]): Skyline {
  const look = new THREE.MeshBasicNodeMaterial({ fog: false });
  look.colorNode = Fn(() => {
    const at = positionWorld, wall = attribute("wall", "float") as unknown as Float, own = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar();
    const flat = vec2(at.x, at.z), wide = texture(o.noise, flat.div(310)), side = vec2(at.x.mul(0.7).add(at.z.mul(0.7)), at.y);
    // Beds a few metres thick, not quite level, each with thinner ones in it.
    const y = at.y.add(wide.r.sub(0.5).mul(9)), row = y.div(8.5).toVar(), bed = floor(row), t = smoothstep(0.42, 0.58, fract(row));
    const pick = (i: Float) => { const k = fract(sin(i.mul(12.9898).add(3.1)).mul(43758.5453)).mul(BEDS.length); return BEDS.reduce<Vec3>((c, b, j) => mix(c, vec3(...b), smoothstep(j - 0.02, j + 0.02, k)) as unknown as Vec3, vec3(...BEDS[0])); };
    const thin = texture(o.noise, vec2(side.x.div(170), y.div(5.2))), fine = texture(o.noise, vec2(side.x.div(46), y.div(1.7))), pits = texture(o.noise, vec2(side.x.div(17), at.y.div(23)));
    const stone = mix(pick(bed), pick(bed.add(1)), t).mul(thin.g.mul(0.55).add(0.74)).mul(fine.r.mul(0.35).add(0.83)).toVar();
    // Dark streaks where water runs down, and cracks down the wall.
    const streak = texture(o.noise, vec2(side.x.div(24), at.y.div(260))), crack = texture(o.noise, vec2(side.x.div(9.5), at.y.div(120)));
    stone.mulAssign(mix(float(1), float(0.5), smoothstep(0.56, 0.78, streak.b).mul(0.8)));
    const split = smoothstep(0.3, 0.42, crack.r).toVar();
    // The skirt: sand and fallen rock, darker where gullies run.
    const rubble = texture(o.noise, flat.div(13)), gully = texture(o.noise, vec2(flat.x.sub(flat.y).div(33), at.y.div(90)));
    const loose = mix(vec3(...sand), vec3(0.25, 0.085, 0.042), rubble.g.mul(0.8).add(gully.r.mul(0.35)).clamp(0, 1)).mul(rubble.b.mul(0.4).add(0.78));
    // (Bushes on it, from so far only dots.)
    const green = smoothstep(0.66, 0.74, texture(o.noise, flat.div(5.3)).r).mul(0.5);
    const on = smoothstep(0.25, 0.75, wall.add(pits.g.sub(0.5).mul(0.5))).toVar(), top = smoothstep(0.75, 0.92, own.y);
    const colour = mix(mix(loose, vec3(0.06, 0.065, 0.03), green), stone, on.mul(float(1).sub(top))).toVar();
    // Its small shapes, which the mesh does not have: the beds' edges and the cracks turn it about.
    const lean = vec3(crack.r.sub(0.5).mul(1.1).add(pits.r.sub(0.5).mul(0.7)), fine.r.sub(0.5).mul(0.9).add(thin.b.sub(0.5).mul(0.7)), crack.g.sub(0.5).mul(1.1).add(pits.b.sub(0.5).mul(0.7))).mul(mix(float(0.35), float(0.8), on));
    const n = normalize(own.add(lean)).toVar(), open = mix(float(0.42), float(1), split.mul(on).add(float(1).sub(on))).mul(mix(float(0.75), float(1), smoothstep(-0.2, 0.5, n.y)));
    const facing = max(dot(n, o.sun), 0).mul(smoothstep(-0.12, 0.22, dot(own, o.sun)));
    const lit = colour.mul(o.sunTint.mul(facing).mul(o.cloud(flat)).mul(mix(float(0.5), float(1), split)).add(o.shadeTint.mul(n.y.mul(0.35).add(0.65)).mul(open)).add(vec3(...sand).mul(o.sunTint).mul(max(o.sun.y, 0)).mul(clamp(float(0.5).sub(own.y.mul(0.5)), 0, 1)).mul(0.55)));
    return vec4(o.air(lit as unknown as Vec3, at), 1);
  })();
  const object = new THREE.Group(), shapes = mesas.map((m) => shapeOf(m, footAt));
  object.name = "place-mesas";
  for (const s of shapes) { const mesh = new THREE.Mesh(s, look); mesh.renderOrder = 3; object.add(mesh); }
  return { object, dispose() { for (const s of shapes) s.dispose(); look.dispose(); } };
}
