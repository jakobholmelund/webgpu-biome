// A mountain range for the skyline of a place: folded up out of ridged noise, then rained on. Water runs down it some
// hundred thousand times, takes rock from the steep and leaves it in the flat, which is what gives a mountain its gullies,
// its spurs and the fans at its feet. One mesh, fine where the land is broken; rock, scree, snow, grass and wood by place.

import * as THREE from "three/webgpu";
import { Fn, dot, float, max, mix, normalize, positionWorld, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import { fbm2, ridgedFbm2 } from "../../src/world/noise.ts";
import { evenMesh } from "../grove/land.ts";
import type { Skyline, SkylineOptions } from "./make.ts";

type Vec3 = THREE.Node<"vec3">;

export interface RangeOptions {
  seed: number;
  /** Middle of the square it is raised in, and the square's side (m). */
  x: number; z: number; side: number;
  /** The land without it (m), and how high the mountains may stand over that at a place (m, 0 for none). */
  land(x: number, z: number): number;
  rise(x: number, z: number): number;
  /** How broad its folds are (m). */
  fold: number;
  /** How many times water runs down it. */
  rain?: number;
}
export interface Range { readonly n: number; readonly cell: number; readonly x0: number; readonly z0: number; readonly heights: Float32Array; at(x: number, z: number): number }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

export function raiseRange(o: RangeOptions): Range {
  const n = 513, cell = o.side / (n - 1), x0 = o.x - o.side / 2, z0 = o.z - o.side / 2, h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + i * cell, z = z0 + j * cell, up = o.rise(x, z);
    let y = o.land(x, z);
    if (up > 0.5) {
      const wx = x + 0.22 * o.fold * fbm2(x / o.fold + 7.3, z / o.fold - 2.1, o.seed + 5, 3), wz = z + 0.22 * o.fold * fbm2(x / o.fold - 4.7, z / o.fold + 9.4, o.seed + 6, 3);
      const ridge = ridgedFbm2(wx / o.fold, wz / o.fold, o.seed, 6), low = 0.5 + 0.5 * fbm2(x / (o.fold * 1.9), z / (o.fold * 1.9), o.seed + 9, 2);
      y += up * (0.16 + 1.02 * ridge ** 1.45 * (0.55 + 0.75 * low));
    }
    h[j * n + i] = y;
  }
  rainOn(h, n, cell, o.rain ?? 130000, o.seed);
  const at = (x: number, z: number) => {
    const u = Math.min(n - 1.001, Math.max(0, (x - x0) / cell)), v = Math.min(n - 1.001, Math.max(0, (z - z0) / cell)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * n + i;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + n] * (1 - a) + h[k + n + 1] * a) * b;
  };
  return { n, cell, x0, z0, heights: h, at };
}

/** Drops of rain, one after another: each runs downhill, carries what its speed can carry, and drops the rest. */
function rainOn(h: Float32Array, n: number, cell: number, drops: number, seed: number): void {
  let s = (seed * 2654435761) >>> 0;
  const roll = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const REACH = 2, brush: [number, number, number][] = [];
  let all = 0;
  for (let b = -REACH; b <= REACH; b++) for (let a = -REACH; a <= REACH; a++) { const w = Math.max(0, REACH + 0.5 - Math.hypot(a, b)); if (w) { brush.push([a, b, w]); all += w; } }
  for (const b of brush) b[2] /= all;
  for (let d = 0; d < drops; d++) {
    let px = REACH + 1 + roll() * (n - 2 * REACH - 4), py = REACH + 1 + roll() * (n - 2 * REACH - 4), dx = 0, dy = 0, speed = 1, water = 1, load = 0;
    for (let step = 0; step < 70; step++) {
      const i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j, k = j * n + i;
      const a = h[k], b = h[k + 1], c = h[k + n], e = h[k + n + 1], gx = ((b - a) * (1 - v) + (e - c) * v) / cell, gy = ((c - a) * (1 - u) + (e - b) * u) / cell, y = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v;
      // (No rain falls into the lake, and what runs into it stops.)
      if (y < 0.5) break;
      dx = dx * 0.08 - gx * 0.92; dy = dy * 0.08 - gy * 0.92;
      const l = Math.hypot(dx, dy);
      if (l < 1e-5) break;
      dx /= l; dy /= l; px += dx; py += dy;
      if (px < REACH + 1 || py < REACH + 1 || px > n - REACH - 3 || py > n - REACH - 3) break;
      const i2 = Math.floor(px), j2 = Math.floor(py), u2 = px - i2, v2 = py - j2, k2 = j2 * n + i2, y2 = (h[k2] * (1 - u2) + h[k2 + 1] * u2) * (1 - v2) + (h[k2 + n] * (1 - u2) + h[k2 + n + 1] * u2) * v2, fall = (y2 - y) / cell;
      const can = Math.max(-fall, 0.02) * speed * water * 5.5;
      if (load > can || fall > 0) {
        const drop = fall > 0 ? Math.min(fall * cell, load) : (load - can) * 0.32;
        load -= drop;
        h[k] += drop * (1 - u) * (1 - v); h[k + 1] += drop * u * (1 - v); h[k + n] += drop * (1 - u) * v; h[k + n + 1] += drop * u * v;
      } else {
        const take = Math.min((can - load) * 0.28, -fall * cell);
        for (const [q, r, w] of brush) h[(j + r) * n + i + q] -= take * w;
        load += take;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - fall * 5)); water *= 0.985;
    }
  }
}

export interface RangeLook {
  /** Where the wood ends and where snow lies the year round (m over the water), and how ragged both lines are. */
  wood: number; snow: number;
  /** Drawn from here outward (m from the middle of the place) to here. */
  from: number; to: number;
}

export function createRange(o: SkylineOptions, range: Range, look: RangeLook): Skyline {
  const { n, cell, x0, z0, heights: h } = range;
  // What a dot needs to know of its place: which way the slope faces, how deep it lies between ridges, where water runs.
  const soft = blurred(blurred(h, n, 6), n, 6), broad = blurred(blurred(h, n, 22), n, 22), data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, l = h[j * n + Math.max(0, i - 1)], r = h[j * n + Math.min(n - 1, i + 1)], u = h[Math.max(0, j - 1) * n + i], d = h[Math.min(n - 1, j + 1) * n + i], len = Math.hypot(l - r, 2 * cell, u - d);
    data[k * 4] = 127.5 + 127.5 * ((l - r) / len); data[k * 4 + 1] = 127.5 + 127.5 * ((u - d) / len);
    data[k * 4 + 2] = 255 * clamp01(0.62 + (h[k] - soft[k]) / 34); data[k * 4 + 3] = 255 * clamp01(0.55 + (h[k] - broad[k]) / 150);
  }
  const map = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;

  const { corners, triangles } = evenMesh(h, n, (i, j) => 0.3 + 0.0011 * Math.hypot(x0 + i * cell, z0 + j * cell)), at = new Float32Array(corners.length * 3), far = new Float32Array(corners.length);
  corners.forEach((k, q) => { const x = x0 + (k % n) * cell, z = z0 + Math.floor(k / n) * cell; far[q] = Math.hypot(x, z); at.set([x, h[k] - 1.6 * smooth(look.from + 60, look.from, far[q]), z], q * 3); });
  const index: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2], near = Math.max(far[a], far[b], far[c]);
    // (Neither what the place itself draws, nor what lies behind the sky.)
    if (near > look.from && near < look.to && Math.max(at[a * 3 + 1], at[b * 3 + 1], at[c * 3 + 1]) > -0.4) index.push(a, b, c);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.BufferAttribute(at, 3));
  shape.setIndex(index);
  shape.computeBoundingSphere();

  const line = uniform(new THREE.Vector2(look.wood, look.snow)), mat = new THREE.MeshBasicNodeMaterial({ fog: false });
  mat.colorNode = Fn(() => {
    const at = positionWorld, flat = vec2(at.x, at.z), baked = texture(map, flat.sub(vec2(x0, z0)).div(cell).add(0.5).div(n)), slant = baked.xy.mul(2).sub(1);
    const own = normalize(vec3(slant.x, max(float(1).sub(dot(slant, slant)), 0.02).sqrt(), slant.y)).toVar(), steep = float(1).sub(own.y).toVar();
    const vast = texture(o.noise, flat.div(530)), wide = texture(o.noise, flat.div(143)), mid = texture(o.noise, flat.div(41)), small = texture(o.noise, flat.div(12.7));
    // On a wall the picture has to run with the height, or it would be drawn out down it.
    const along = flat.x.mul(0.74).add(flat.y.mul(0.67)), wall = texture(o.noise, vec2(along.div(38), at.y.div(21))), crag = texture(o.noise, vec2(along.div(11), at.y.div(7.5)));
    const rag = wide.r.sub(0.5).mul(1.1).add(mid.g.sub(0.5).mul(0.9)).add(small.r.sub(0.5).mul(0.4)).toVar(), high = at.y.add(rag.mul(62)).toVar();
    const bed = texture(o.noise, vec2(along.div(420), at.y.add(vast.g.mul(60)).div(17)));

    const rock = mix(vec3(0.115, 0.11, 0.108), vec3(0.235, 0.218, 0.198), wall.r.mul(0.5).add(crag.g.mul(0.28)).add(bed.g.mul(0.3))).mul(mix(vec3(0.94, 0.97, 1.05), vec3(1.12, 1, 0.86), vast.b));
    const scree = mix(vec3(0.205, 0.198, 0.185), vec3(0.3, 0.288, 0.265), mid.b.mul(0.55).add(small.b.mul(0.45)));
    const turf = mix(vec3(0.07, 0.088, 0.03), vec3(0.155, 0.155, 0.062), wide.b.mul(0.6).add(small.g.mul(0.4)));
    // A wood from so far is spires, darker between them.
    const spire = texture(o.noise, vec2(along.div(17), at.y.div(38))), wood = mix(vec3(0.011, 0.019, 0.012), vec3(0.045, 0.062, 0.028), spire.b.mul(0.62).add(small.b.mul(0.38)));

    const bare = smoothstep(0.2, 0.36, steep.add(crag.r.sub(0.5).mul(0.16))), lying = smoothstep(0.09, 0.17, steep).mul(float(1).sub(bare)), up = smoothstep(line.x.sub(40), line.x.add(55), high);
    const trees = float(1).sub(smoothstep(-24, 14, high.sub(line.x))).mul(float(1).sub(smoothstep(0.34, 0.5, steep))).mul(smoothstep(0.32, 0.5, wide.g.mul(0.5).add(mid.r.mul(0.35)).add(0.22))).toVar();
    const snowy = smoothstep(-34, 46, high.sub(line.y).add(float(0.6).sub(baked.z).mul(170)).sub(steep.mul(120))).mul(float(1).sub(smoothstep(0.33, 0.52, steep.add(crag.b.sub(0.5).mul(0.24))))).toVar();
    const ground = mix(mix(turf, scree, max(lying.mul(up), smoothstep(line.x.add(40), line.x.add(140), high).mul(0.75))), rock, bare).toVar();
    const colour = mix(mix(ground, wood, trees), vec3(0.8, 0.835, 0.89), snowy).toVar();

    const rough = mix(mix(float(0.42), float(1.05), bare), float(0.14), snowy);
    const lean = vec3(wall.g.sub(0.5).add(crag.g.sub(0.5).mul(0.8)).add(mid.r.sub(0.5).mul(0.6)), spire.g.sub(0.5).mul(trees).mul(1.3), wall.b.sub(0.5).add(crag.b.sub(0.5).mul(0.8)).add(mid.b.sub(0.5).mul(0.6))).mul(rough);
    const n1 = normalize(own.add(lean)), open = baked.z.mul(0.75).add(0.3).mul(baked.w.mul(0.4).add(0.68)).clamp(0, 1.15).mul(mix(float(1), spire.b.mul(0.7).add(0.5), trees)).toVar();
    const facing = max(dot(n1, o.sun), 0).mul(smoothstep(-0.06, 0.24, dot(own, o.sun)));
    const lit = colour.mul(o.sunTint.mul(facing).mul(o.cloud(flat)).mul(smoothstep(0.1, 0.6, open)).add(o.shadeTint.mul(n1.y.mul(0.35).add(0.65)).mul(open)));
    return vec4(o.air(lit as unknown as Vec3, at), 1);
  })();
  const object = new THREE.Mesh(shape, mat);
  object.name = "place-mountains";
  object.renderOrder = 3;
  object.frustumCulled = false;
  return { object, dispose() { shape.dispose(); mat.dispose(); map.dispose(); } };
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
