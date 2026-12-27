// Lianas: ropes of wood that hang out of the crowns or run from one tree to the next. Tubes along the curve a rope
// takes, bark and moss worked out on the spot, and a little sway where they hang free.

import * as THREE from "three/webgpu";
import { Fn, attribute, dot, max, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, texture, vec2, vec3, vec4 } from "three/tsl";
import type { Shade } from "../grove/shade.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;
type Point = readonly [number, number, number];

export interface Vine {
  /** From where to where (m): `to` left out, it hangs free from `from` down to the height `down`. */
  from: Point; to?: Point; down?: number;
  /** How far its middle hangs under the line between its ends (m), and how thick it is (m). */
  sag?: number; thick: number;
  /** Chance of its own, 0..1. */
  seed: number;
}
export interface VinesOptions {
  shade: Shade; noise: THREE.Texture; time: Float;
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  air: (colour: Vec3, at: Vec3) => Vec3;
  vines: readonly Vine[];
}

const SIDES = 6, TAU = Math.PI * 2;

/** The points a vine runs through. It is no straight rope: it has grown, and bends as it once found its way. */
function course(v: Vine): Point[] {
  const out: Point[] = [], [x, y, z] = v.from, long = v.to ? Math.hypot(v.to[0] - x, v.to[1] - y, v.to[2] - z) : y - (v.down ?? 0), n = Math.max(8, Math.min(40, Math.round(long / 0.5)));
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = v.seed * 40 + t * long * 0.55, w = 0.05 + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.2)), bx = w * (Math.sin(a) + 0.5 * Math.sin(a * 2.3 + 1)), bz = w * (Math.cos(a * 0.9 + 2) + 0.5 * Math.sin(a * 1.9));
    if (v.to) out.push([x + (v.to[0] - x) * t + bx, y + (v.to[1] - y) * t - (v.sag ?? 0) * 4 * t * (1 - t), z + (v.to[2] - z) * t + bz]);
    else out.push([x + bx * 1.6 + 0.35 * t * t * Math.sin(v.seed * 17), y - long * t, z + bz * 1.6 + 0.35 * t * t * Math.cos(v.seed * 23)]);
  }
  return out;
}

export function createVines(o: VinesOptions) {
  const at: number[] = [], normal: number[] = [], own: number[] = [], index: number[] = [];
  for (const v of o.vines) {
    const line = course(v), first = at.length / 3, side = new THREE.Vector3(), up = new THREE.Vector3(), way = new THREE.Vector3(), out = new THREE.Vector3();
    let run = 0;
    line.forEach((p, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], t = i / (line.length - 1);
      way.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      side.crossVectors(way, up.set(0.31, 0.17, 0.94)).normalize();
      up.crossVectors(side, way);
      if (i) run += Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1], p[2] - line[i - 1][2]);
      // (Thinner toward a free end, and never even.)
      const r = 0.5 * v.thick * (v.to ? 1 : 1 - 0.55 * t) * (1 + 0.16 * Math.sin(run * 5.1 + v.seed * 9)), loose = v.to ? Math.sin(Math.PI * t) * 0.5 : t;
      for (let k = 0; k < SIDES; k++) {
        const c = (k / SIDES) * TAU + run * 0.9;
        out.copy(side).multiplyScalar(Math.cos(c)).addScaledVector(up, Math.sin(c));
        at.push(p[0] + out.x * r, p[1] + out.y * r, p[2] + out.z * r);
        normal.push(out.x, out.y, out.z);
        own.push(loose, v.seed, run, k / SIDES);
        if (i) { const q = first + i * SIDES + k, w = first + i * SIDES + ((k + 1) % SIDES); index.push(q, q - SIDES, w - SIDES, q, w - SIDES, w); }
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("own", new THREE.Float32BufferAttribute(own, 4));
  g.setIndex(index);
  const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false }), mine = attribute("own", "vec4") as unknown as THREE.Node<"vec4">;
  const beat = o.time.mul(mine.y.mul(0.3).add(0.62)).add(mine.y.mul(TAU * 3));
  m.positionNode = positionGeometry.add(vec3(sin(beat), 0, sin(beat.mul(0.83).add(1.7)).mul(0.8)).mul(mine.x.mul(mine.x)).mul(0.09));
  m.colorNode = Fn(() => {
    const place = positionWorld, n = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar(), grain = texture(o.noise, vec2(mine.z.div(0.9), mine.w.mul(0.5).add(mine.y))), slow = texture(o.noise, vec2(mine.z.div(5.3).add(mine.y.mul(3)), mine.y));
    const bark = mix(vec3(0.05, 0.036, 0.024), vec3(0.17, 0.135, 0.095), grain.b.mul(0.65).add(grain.g.mul(0.35))).mul(slow.g.mul(0.6).add(0.7)), moss = mix(vec3(0.028, 0.05, 0.012), vec3(0.08, 0.125, 0.03), grain.b);
    const own2 = mix(bark, moss, smoothstep(0.46, 0.66, slow.r.add(grain.g.sub(0.5).mul(0.35)).add(n.y.mul(0.14))).mul(0.85));
    const sunny = o.shade.onThing(place as unknown as Vec3, n as unknown as Vec3, 6).mul(o.shade.past(vec2(place.x, place.z) as unknown as THREE.Node<"vec2">));
    return vec4(o.air(own2.mul(o.sunTint.mul(max(dot(n, o.sun), 0)).mul(sunny).add(o.shadeTint.mul(n.y.mul(0.3).add(0.7)))) as unknown as Vec3, place as unknown as Vec3), 1);
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.name = "place-vines";
  mesh.renderOrder = 1;
  return { object: mesh, dispose() { g.dispose(); m.dispose(); } };
}
