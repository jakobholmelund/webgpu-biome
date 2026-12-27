// Mesas and buttes on a desert's skyline: a sheer wall of sandstone that has come away slab by slab along its cracks, on a
// long slope of ledges and of what has fallen. Each is one closed mesh; the beds and the streaks are drawn by place.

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

const SKIRT = 15, WALL = 30, TOP = 4;
const hash = (i: number, k: number) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Smooth noise along a closed line: `at` 0..1 round it, `n` bumps on it, -1..1. */
const round1 = (at: number, n: number, k: number) => {
  const p = (((at % 1) + 1) % 1) * n, i = Math.floor(p), f = p - i, t = f * f * (3 - 2 * f);
  return (hash(i % n, k) * (1 - t) + hash((i + 1) % n, k) * t) * 2 - 1;
};
/** A closed line broken into `n` pieces of unlike length: which one a place is in, and how far from the nearest break (as a share of the line). */
function pieces(n: number, k: number) {
  const ends = [0];
  for (let i = 0; i < n; i++) ends.push(ends[i] + 0.35 + hash(i, k) ** 2 * 1.6);
  const all = ends[n];
  return (at: number) => { const p = at * all; let i = 0; while (i < n - 1 && ends[i + 1] <= p) i++; return { i, off: Math.min(p - ends[i], ends[i + 1] - p) / all }; };
}

function shapeOf(m: Mesa, footAt: (x: number, z: number) => number): THREE.BufferGeometry {
  const about = 4.4 * (m.long + m.wide), round = Math.round(Math.min(420, Math.max(170, about / 2.9))), rows = SKIRT + WALL + TOP, short = Math.min(m.long, m.wide);
  const at = new Float32Array((round + 1) * rows * 3), kind = new Float32Array((round + 1) * rows * 2), index: number[] = [];
  const share = m.wall ?? 0.55, skirt = m.high * (1 - share), reach = m.long + skirt * 1.8;
  const base = Math.min(...Array.from({ length: 16 }, (_, i) => footAt(m.x + Math.cos(i * 0.3927) * reach, m.z + Math.sin(i * 0.3927) * reach))) - 2;
  const great = pieces(Math.max(6, Math.round(about / 62)), m.seed + 20), small = pieces(Math.max(22, Math.round(about / 13)), m.seed + 21);
  const beds = Array.from({ length: WALL }, (_, j) => hash(Math.floor(j / 4), m.seed + 5) - 0.5);
  for (let i = 0; i <= round; i++) {
    const u = (i % round) / round, a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), p = 3;
    // (Nearer a box with worn corners than an ellipse, with bays and spurs.)
    const outline = (Math.abs(c / m.long) ** p + Math.abs(s / m.wide) ** p) ** (-1 / p) * (1 + 0.12 * round1(u, 6, m.seed) + 0.06 * round1(u, 15, m.seed + 1));
    const g = great(u), f = small(u), cleft = Math.exp(-(((g.off * about) / 3.4) ** 2)), crack = Math.exp(-(((f.off * about) / 1.7) ** 2));
    const back = short * (0.17 * hash(g.i, m.seed + 30) + 0.05 * hash(f.i, m.seed + 31) + 0.15 * cleft + 0.05 * crack);
    // How high this slab still stands, and the great piece it belongs to.
    const lost = hash(g.i, m.seed + 32) < 0.34 ? 0.12 + 0.4 * hash(g.i, m.seed + 33) : 0, worn = hash(f.i, m.seed + 34) < 0.35 ? 0.16 * hash(f.i, m.seed + 35) : 0.02 * hash(f.i, m.seed + 36);
    const stands = 1 - Math.min(0.62, lost + worn), next = short * (0.12 + 0.12 * hash(g.i, m.seed + 37));
    const wall = (h: number) => outline - back - short * 0.075 * h + beds[Math.min(WALL - 1, Math.floor(h * WALL))] * short * 0.028 - (h > stands ? next : 0) - (h > 0.93 ? short * 0.03 : 0);
    for (let j = 0; j < rows; j++) {
      let r: number, y: number, sheer = 0, deep = 0;
      if (j < SKIRT) {
        // The slope: ledge and scree by turns, gullies deeper lower down, a fan of rubble under every cleft.
        const t = j / SKIRT, down = 1 - t, step = 0.034 * Math.sin(t * Math.PI * 2 * 3.5 + 0.6 * round1(u, 5, m.seed + 9)) * Math.sin(Math.PI * t);
        r = wall(0) + skirt * 1.75 * down ** 1.3 + short * down * (0.07 * round1(u, 29, m.seed + 4) + 0.05 * round1(u, 67, m.seed + 7)) * (1 + down) + skirt * 0.32 * cleft * down * t * 3;
        y = skirt * (t + step); deep = 0.35 * Math.max(0, -round1(u, 29, m.seed + 4)) * down;
      } else if (j < SKIRT + WALL) {
        const h = (j - SKIRT) / (WALL - 1);
        r = wall(h); y = skirt + (m.high - skirt) * h; sheer = 1; deep = Math.max(cleft, 0.8 * crack) * (h > stands ? 0.3 : 1);
      } else {
        const t = (j - SKIRT - WALL + 1) / TOP;
        r = wall(1) * (1 - t); y = m.high * (1 + 0.02 * Math.sin(t * 3 + m.seed) * t);
      }
      const x = c * r, z = s * r, cs = Math.cos(m.turn), sn = Math.sin(m.turn), k = j * (round + 1) + i;
      at.set([m.x + x * cs - z * sn, base + y, m.z + x * sn + z * cs], k * 3);
      kind.set([sheer, 1 - Math.min(1, deep)], k * 2);
      if (i && j) index.push(k, k - round - 2, k - 1, k, k - round - 1, k - round - 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(at, 3));
  g.setAttribute("kind", new THREE.BufferAttribute(kind, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  // (The first and the last line stand in one place and must shine alike.)
  const n = g.getAttribute("normal") as THREE.BufferAttribute, v = new THREE.Vector3();
  for (let j = 0; j < rows; j++) {
    const a = j * (round + 1), b = a + round;
    v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  return g;
}

/** Linear colours: the wall, its darker and its paler beds, the shale of the slope and its thin pale ledges. */
const STONE = vec3(0.39, 0.15, 0.075), DARK = vec3(0.27, 0.094, 0.05), PALE = vec3(0.47, 0.23, 0.13), SHALE = vec3(0.25, 0.088, 0.05), LEDGE = vec3(0.42, 0.24, 0.15);

export function createMesas(o: SkylineOptions, mesas: readonly Mesa[], footAt: (x: number, z: number) => number, sand: readonly [number, number, number]): Skyline {
  const look = new THREE.MeshBasicNodeMaterial({ fog: false });
  look.colorNode = Fn(() => {
    const at = positionWorld, kind = attribute("kind", "vec2") as unknown as THREE.Node<"vec2">, own = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar();
    const flat = vec2(at.x, at.z), wide = texture(o.noise, flat.div(310)), side = at.x.mul(0.7).add(at.z.mul(0.7));
    // Beds a few metres thick and not quite level, thinner ones in them.
    const y = at.y.add(wide.r.sub(0.5).mul(7)), bed = floor(y.div(9.5)), lot = (i: Float) => fract(sin(i.mul(12.9898).add(3.1)).mul(43758.5453)), roll = mix(lot(bed), lot(bed.add(1)), smoothstep(0.86, 0.98, fract(y.div(9.5))));
    const thin = texture(o.noise, vec2(side.div(190), y.div(4.6))), fine = texture(o.noise, vec2(side.div(52), y.div(1.5))), pits = texture(o.noise, vec2(side.div(17), at.y.div(23)));
    const cliff = mix(mix(STONE, DARK, smoothstep(0.55, 0.95, roll).mul(0.7)), PALE, smoothstep(0.24, 0.05, roll).mul(0.6)).mul(thin.g.mul(0.34).add(0.84)).mul(fine.r.mul(0.24).add(0.88)).toVar();
    // Dark where water runs down it, from the rim, and down some of the slabs all the way.
    const streak = texture(o.noise, vec2(side.div(31), at.y.div(420))), crack = texture(o.noise, vec2(side.div(11), at.y.div(150)));
    cliff.mulAssign(mix(vec3(1), vec3(0.42, 0.44, 0.5), smoothstep(0.52, 0.76, streak.b.mul(0.7).add(pits.b.mul(0.3))).mul(0.75)));
    // The slope: shale with thin pale ledges across it, sand and rubble over most of both.
    const rubble = texture(o.noise, flat.div(13)), drift = texture(o.noise, flat.div(47)), rib = smoothstep(0.7, 0.86, texture(o.noise, vec2(side.div(260), y.div(7.4))).g.mul(0.7).add(thin.r.mul(0.3)));
    const covered = smoothstep(0.35, 0.6, drift.g.mul(0.6).add(rubble.g.mul(0.4)).add(own.y.sub(0.8).mul(1.2)));
    const loose = mix(mix(SHALE, LEDGE, rib.mul(0.8)), vec3(...sand).mul(0.92), covered.mul(0.8)).mul(rubble.b.mul(0.5).add(0.72));
    const green = smoothstep(0.64, 0.73, texture(o.noise, flat.div(5.3)).r.mul(0.7).add(drift.b.mul(0.3))).mul(0.55);
    const on = smoothstep(0.3, 0.7, kind.x.add(pits.g.sub(0.5).mul(0.4))).toVar(), top = smoothstep(0.72, 0.9, own.y);
    const colour = mix(mix(loose, vec3(0.075, 0.075, 0.035), green), cliff, on.mul(float(1).sub(top))).toVar();
    // Its small shapes, which the mesh does not have.
    const lean = vec3(crack.r.sub(0.5).add(pits.r.sub(0.5).mul(0.6)), fine.r.sub(0.5).mul(0.6).add(thin.b.sub(0.5).mul(0.5)), crack.g.sub(0.5).add(pits.b.sub(0.5).mul(0.6))).mul(mix(float(0.45), float(0.75), on));
    const n = normalize(own.add(lean)).toVar(), open = kind.y.mul(0.68).add(0.32).mul(mix(float(0.75), float(1), smoothstep(-0.2, 0.5, n.y))).toVar();
    const facing = max(dot(n, o.sun), 0).mul(smoothstep(-0.12, 0.22, dot(own, o.sun))).mul(smoothstep(0.1, 0.65, kind.y));
    // (And what the sand below throws back at it.)
    const back = vec3(...sand).mul(o.sunTint).mul(max(o.sun.y, 0).mul(0.6).add(0.06)).mul(clamp(float(0.6).sub(own.y.mul(0.6)), 0, 1)).mul(open).mul(0.6);
    const lit = colour.mul(o.sunTint.mul(facing).mul(o.cloud(flat)).add(o.shadeTint.mul(n.y.mul(0.35).add(0.65)).mul(open)).add(back));
    return vec4(o.air(lit as unknown as Vec3, at), 1);
  })();
  const object = new THREE.Group(), shapes = mesas.map((m) => shapeOf(m, footAt));
  object.name = "place-mesas";
  for (const s of shapes) { const mesh = new THREE.Mesh(s, look); mesh.renderOrder = 3; object.add(mesh); }
  return { object, dispose() { for (const s of shapes) s.dispose(); look.dispose(); } };
}
