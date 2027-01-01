// Lianas, leafy climbers, and hanging moss curtains: woody ropes that hang out of the crowns or span between trees,
// double-sided curved leaf sprays with warm backlit translucency, and gossamer beard-lichen curtains swaying in the breeze.

import * as THREE from "three/webgpu";
import { Fn, abs, attribute, cameraPosition, clamp, dot, exp, float, max, mix, normalize, positionGeometry, positionWorld, pow, sin, smoothstep, texture, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Shade } from "../grove/shade.ts";

type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;
type Point = readonly [number, number, number];

export type VineKind = "liana" | "curtain" | "climber";

export interface Vine {
  /** From where to where (m): `to` left out, it hangs free from `from` down to the height `down`. */
  from: Point; to?: Point; down?: number;
  /** How far its middle hangs under the line between its ends (m), and how thick it is (m). */
  sag?: number; thick: number;
  /** Chance of its own, 0..1. */
  seed: number;
  /** What kind of hanging growth it is (default `"liana"`). */
  kind?: VineKind;
  /** Whether lush leaves grow along this liana or climber. */
  leafy?: boolean;
  /** Optional leaf size multiplier (default 1). */
  leafScale?: number;
}
export interface VinesOptions {
  shade: Shade; noise: THREE.Texture; time: Float;
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  air: (colour: Vec3, at: Vec3) => Vec3;
  vines: readonly Vine[];
}

const SIDES = 6, TAU = Math.PI * 2;

/** Deterministic pseudo-random helper seeded from a vine's seed and step index. */
const hash = (s: number) => {
  const x = Math.sin(s * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

/** The points a vine runs through. It is no straight rope: it has grown, and bends as it once found its way. */
function course(v: Vine): Point[] {
  const out: Point[] = [], [x, y, z] = v.from, long = v.to ? Math.hypot(v.to[0] - x, v.to[1] - y, v.to[2] - z) : y - (v.down ?? 0), n = Math.max(8, Math.min(40, Math.round(long / 0.5)));
  const wiggle = v.kind === "climber" ? 0.55 : 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = v.seed * 40 + t * long * 0.55, w = (0.05 + 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.2))) * wiggle, bx = w * (Math.sin(a) + 0.5 * Math.sin(a * 2.3 + 1)), bz = w * (Math.cos(a * 0.9 + 2) + 0.5 * Math.sin(a * 1.9));
    if (v.to) out.push([x + (v.to[0] - x) * t + bx, y + (v.to[1] - y) * t - (v.sag ?? 0) * 4 * t * (1 - t), z + (v.to[2] - z) * t + bz]);
    else out.push([x + bx * 1.6 + 0.35 * wiggle * t * t * Math.sin(v.seed * 17), y - long * t, z + bz * 1.6 + 0.35 * wiggle * t * t * Math.cos(v.seed * 23)]);
  }
  return out;
}

export function createVines(o: VinesOptions) {
  const group = new THREE.Group();
  group.name = "place-vines";
  const disposables: { dispose(): void }[] = [];

  // 1. Woody rope & climber stem geometry
  const at: number[] = [], normal: number[] = [], own: number[] = [], index: number[] = [];
  // 2. Curved double-sided botanical leaf sprays along leafy lianas & climbers
  const lAt: number[] = [], lNorm: number[] = [], lUv: number[] = [], lOwn: number[] = [], lIdx: number[] = [];
  // 3. Hanging moss / beard-lichen curtains
  const cAt: number[] = [], cNorm: number[] = [], cUv: number[] = [], cOwn: number[] = [], cIdx: number[] = [];

  const side = new THREE.Vector3(), up = new THREE.Vector3(), way = new THREE.Vector3(), out = new THREE.Vector3();
  const lFwd = new THREE.Vector3(), lRight = new THREE.Vector3(), lUp = new THREE.Vector3(), tmp = new THREE.Vector3();

  for (const v of o.vines) {
    const kind = v.kind ?? "liana";
    if (kind === "curtain") {
      // Multi-ribbon hanging moss / beard-lichen curtain draping downward from `v.from` to `v.down`
      const [fx, fy, fz] = v.from;
      const long = Math.max(0.8, fy - (v.down ?? fy - 2.6));
      const ribbons = 3;
      const segs = Math.max(6, Math.min(14, Math.round(long / 0.45)));
      for (let r = 0; r < ribbons; r++) {
        const s0 = v.seed * 31.7 + r * 7.31;
        const ang = (r / ribbons) * Math.PI + hash(s0) * 0.7;
        const offR = (r === 0 ? 0 : 0.08 + 0.14 * hash(s0 + 1.1));
        const ox = fx + Math.cos(ang * 2.1) * offR;
        const oz = fz + Math.sin(ang * 2.1) * offR;
        const rLen = long * (0.68 + 0.36 * hash(s0 + 2.3));
        const baseW = Math.max(0.14, v.thick * (5.5 + 3.2 * hash(s0 + 3.7)));
        const dx = Math.cos(ang), dz = Math.sin(ang);
        const nx = -dz, nz = dx;
        const first = cAt.length / 3;
        const rSeed = hash(s0 + 4.9);
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const taper = Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.5) * (1 - 0.52 * t * t) + 0.14 * (1 - t);
          const halfW = baseW * 0.5 * taper * (0.82 + 0.28 * Math.sin(t * 7.4 + s0));
          const driftX = 0.09 * Math.sin(t * 4.2 + s0) * t;
          const driftZ = 0.09 * Math.cos(t * 3.7 + s0 * 1.3) * t;
          const py = fy - rLen * t;
          const loose = Math.pow(t, 1.35);
          for (const sgn of [-1, 1]) {
            cAt.push(ox + driftX + dx * halfW * sgn, py, oz + driftZ + dz * halfW * sgn);
            cNorm.push(nx, 0.22, nz);
            cUv.push(sgn < 0 ? 0 : 1, t);
            cOwn.push(loose, rSeed, rLen * t, hash(s0 + 6.1));
          }
          if (i) {
            const q = first + i * 2;
            cIdx.push(q, q - 2, q - 1, q, q - 1, q + 1);
          }
        }
      }
      continue;
    }

    const line = course(v), first = at.length / 3;
    const isClimber = kind === "climber";
    const thick = isClimber ? Math.min(v.thick, 0.022) : v.thick;
    let run = 0;
    let nextLeafRun = 0.18 + 0.2 * hash(v.seed * 19.3);
    const leafStep = isClimber ? 0.17 : 0.27;
    const leafScale = (v.leafScale ?? 1) * (isClimber ? 0.88 : 1.0);
    let leafIdx = 0;

    line.forEach((p, i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], t = i / (line.length - 1);
      way.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      side.crossVectors(way, up.set(0.31, 0.17, 0.94)).normalize();
      up.crossVectors(side, way);
      if (i) run += Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1], p[2] - line[i - 1][2]);
      // (Thinner toward a free end, and never even.)
      const r = 0.5 * thick * (v.to ? 1 : 1 - 0.55 * t) * (1 + 0.16 * Math.sin(run * 5.1 + v.seed * 9));
      const loose = v.to ? Math.sin(Math.PI * t) * 0.5 : (isClimber ? t * 0.42 : t);
      for (let k = 0; k < SIDES; k++) {
        const c = (k / SIDES) * TAU + run * 0.9;
        out.copy(side).multiplyScalar(Math.cos(c)).addScaledVector(up, Math.sin(c));
        at.push(p[0] + out.x * r, p[1] + out.y * r, p[2] + out.z * r);
        normal.push(out.x, out.y, out.z);
        own.push(loose, v.seed, run, k / SIDES);
        if (i) { const q = first + i * SIDES + k, w = first + i * SIDES + ((k + 1) % SIDES); index.push(q, q - SIDES, w - SIDES, q, w - SIDES, w); }
      }

      // Emit arched botanical leaf sprays along leafy lianas and cliff climbers
      if ((v.leafy || isClimber) && i > 0 && i < line.length - 1 && run >= nextLeafRun) {
        const prevP = line[i - 1];
        const segLen = Math.max(1e-4, Math.hypot(p[0] - prevP[0], p[1] - prevP[1], p[2] - prevP[2]));
        while (nextLeafRun <= run) {
          const frac = clampNum(1 - (run - nextLeafRun) / segLen, 0, 1);
          const bx = prevP[0] + (p[0] - prevP[0]) * frac;
          const by = prevP[1] + (p[1] - prevP[1]) * frac;
          const bz = prevP[2] + (p[2] - prevP[2]) * frac;
          const pairCount = isClimber ? 2 : (hash(v.seed * 71 + leafIdx * 3.1) > 0.35 ? 2 : 1);
          for (let m = 0; m < pairCount; m++) {
            const h0 = hash(v.seed * 113 + leafIdx * 17.3 + m * 5.7);
            const h1 = hash(v.seed * 137 + leafIdx * 23.1 + m * 9.3);
            const h2 = hash(v.seed * 151 + leafIdx * 29.7 + m * 11.1);
            const ang = leafIdx * 2.39996 + m * Math.PI + (h0 - 0.5) * 0.65;
            // Outward radial direction from vine axis, tilted gently downward like a heavy tropical leaf
            lFwd.copy(side).multiplyScalar(Math.cos(ang)).addScaledVector(up, Math.sin(ang));
            lFwd.y = lFwd.y * 0.45 - 0.25 - 0.32 * h1;
            lFwd.normalize();
            lRight.crossVectors(lFwd, tmp.set(0, 1, 0));
            if (lRight.lengthSq() < 1e-4) lRight.set(1, 0, 0);
            else lRight.normalize();
            lUp.crossVectors(lRight, lFwd).normalize();
            if (lUp.y < 0) { lUp.negate(); lRight.negate(); }

            const lLen = (0.24 + 0.16 * h2) * leafScale * (v.to ? 1 : 1.08 - 0.22 * t);
            const lWid = lLen * (0.68 + 0.22 * h0);
            const droop = lLen * (0.22 + 0.16 * h1);
            const cup = lWid * 0.14;
            const petiole = r + 0.015;
            const ox = bx + lFwd.x * petiole, oy = by + lFwd.y * petiole, oz = bz + lFwd.z * petiole;
            const baseIdx = lAt.length / 3;
            const leafTone = h2;

            // 7-vertex, 6-triangle cupped & drooping botanical leaf blade:
            //   0: petiole base (0.5, 0)
            //   1: left lobe   (0, 0.32)    2: midrib lower (0.5, 0.34)   3: right lobe (1, 0.32)
            //   4: left upper  (0.14, 0.7)  5: right upper  (0.86, 0.7)
            //   6: acuminate tip (0.5, 1)
            const pts: [number, number, number, number, number, number][] = [
              // [fwdFrac, rightFrac, upOffset, u, v, normalTiltOut]
              [0.0, 0.0, 0.0, 0.5, 0.0, 0],
              [0.32, -0.5, cup - droop * 0.15, 0.0, 0.32, -0.35],
              [0.34, 0.0, -droop * 0.12, 0.5, 0.34, 0],
              [0.32, 0.5, cup - droop * 0.15, 1.0, 0.32, 0.35],
              [0.70, -0.36, cup * 0.6 - droop * 0.55, 0.14, 0.70, -0.25],
              [0.70, 0.36, cup * 0.6 - droop * 0.55, 0.86, 0.70, 0.25],
              [1.0, 0.0, -droop, 0.5, 1.0, 0],
            ];
            for (const [ff, rf, uo, uu, vv, nt] of pts) {
              lAt.push(
                ox + lFwd.x * (ff * lLen) + lRight.x * (rf * lWid) + lUp.x * uo,
                oy + lFwd.y * (ff * lLen) + lRight.y * (rf * lWid) + lUp.y * uo,
                oz + lFwd.z * (ff * lLen) + lRight.z * (rf * lWid) + lUp.z * uo,
              );
              const nx = lUp.x + lRight.x * nt + lFwd.x * (vv * 0.35);
              const ny = lUp.y + lRight.y * nt + lFwd.y * (vv * 0.35);
              const nz = lUp.z + lRight.z * nt + lFwd.z * (vv * 0.35);
              const nl = Math.hypot(nx, ny, nz) || 1;
              lNorm.push(nx / nl, ny / nl, nz / nl);
              lUv.push(uu, vv);
              lOwn.push(loose, v.seed, nextLeafRun, leafTone);
            }
            lIdx.push(
              baseIdx + 0, baseIdx + 1, baseIdx + 2,
              baseIdx + 0, baseIdx + 2, baseIdx + 3,
              baseIdx + 1, baseIdx + 4, baseIdx + 2,
              baseIdx + 2, baseIdx + 5, baseIdx + 3,
              baseIdx + 4, baseIdx + 6, baseIdx + 2,
              baseIdx + 2, baseIdx + 6, baseIdx + 5,
            );
          }
          leafIdx++;
          nextLeafRun += leafStep * (0.7 + 0.65 * hash(v.seed * 89 + leafIdx * 13.7));
        }
      }
    });
  }

  // ---- Mesh 1: Woody ropes ----
  if (at.length > 0) {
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
    mesh.name = "place-vines-wood";
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(g, m);
  }

  // ---- Mesh 2: Curved botanical vine leaves with backlit translucency ----
  if (lAt.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(lAt, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(lNorm, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(lUv, 2));
    g.setAttribute("own", new THREE.Float32BufferAttribute(lOwn, 4));
    g.setIndex(lIdx);
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false, alphaTest: 0.42 });
    const mine = attribute("own", "vec4") as unknown as THREE.Node<"vec4">;
    const coord = uv();
    const beat = o.time.mul(mine.y.mul(0.3).add(0.62)).add(mine.y.mul(TAU * 3));
    const ropeSway = vec3(sin(beat), 0, sin(beat.mul(0.83).add(1.7)).mul(0.8)).mul(mine.x.mul(mine.x)).mul(0.09);
    const flutterPhase = o.time.mul(2.15).add(mine.z.mul(4.3)).add(mine.w.mul(TAU));
    const flutter = vec3(sin(flutterPhase).mul(0.012), sin(flutterPhase.mul(1.37)).mul(0.016), sin(flutterPhase.mul(0.89).add(1.2)).mul(0.012)).mul(coord.y);
    m.positionNode = positionGeometry.add(ropeSway).add(flutter);

    // Heart-lanceolate organic leaf silhouette
    m.opacityNode = Fn(() => {
      const lx = abs(coord.x.mul(2).sub(1));
      const ly = coord.y;
      const lobe = smoothstep(0.0, 0.24, ly).mul(pow(max(float(0.001), float(1).sub(ly)), 0.56)).mul(1.16);
      const heartNotch = smoothstep(0.0, 0.14, ly.add(lx.mul(0.28)));
      const widthMask = lobe.mul(heartNotch);
      return smoothstep(widthMask.add(0.045), widthMask.sub(0.045), lx);
    })();

    m.colorNode = Fn(() => {
      const place = positionWorld;
      const n = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar();
      const lx = abs(coord.x.mul(2).sub(1));
      const ly = coord.y;
      const grain = texture(o.noise, vec2(coord.x.mul(2.1).add(mine.w.mul(5)), ly.mul(2.1).add(mine.y.mul(3))));
      // Botanical veins: pale midrib + angled lateral ribs
      const midrib = exp(lx.mul(-18)).mul(float(1).sub(ly.mul(0.65)));
      const latVeins = pow(max(float(0), sin(ly.mul(22).sub(lx.mul(10)))), 6).mul(smoothstep(0.85, 0.15, lx)).mul(0.28);
      const deepGreen = vec3(0.052, 0.125, 0.030);
      const lushGreen = vec3(0.118, 0.225, 0.052);
      const youngTip = vec3(0.185, 0.285, 0.062);
      const baseCol = mix(deepGreen, lushGreen, mine.w.mul(0.65).add(grain.r.mul(0.35))).toVar();
      baseCol.assign(mix(baseCol, youngTip, smoothstep(0.55, 1.0, ly).mul(0.38).add(midrib.mul(0.35)).add(latVeins.mul(0.22))));
      const sunny = o.shade.onThing(place as unknown as Vec3, n as unknown as Vec3, 6).mul(o.shade.past(vec2(place.x, place.z) as unknown as THREE.Node<"vec2">));
      const viewDir = normalize(place.sub(cameraPosition));
      const ndl = max(dot(n, o.sun), 0);
      const wrapBack = max(dot(n.negate(), o.sun), 0);
      const fwdScatter = pow(clamp(dot(viewDir, o.sun), 0, 1), 3);
      const direct = o.sunTint.mul(ndl.mul(0.92).add(wrapBack.mul(0.28))).mul(sunny);
      const through = o.sunTint.mul(vec3(0.95, 1.25, 0.32)).mul(fwdScatter.mul(0.85).add(wrapBack.mul(0.42))).mul(sunny);
      const amb = o.shadeTint.mul(n.y.mul(0.35).add(0.75));
      const lit = baseCol.mul(direct.add(amb).add(through));
      return vec4(o.air(lit as unknown as Vec3, place as unknown as Vec3), 1);
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.name = "place-vines-leaves";
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(g, m);
  }

  // ---- Mesh 3: Hanging moss / beard-lichen curtains ----
  if (cAt.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(cAt, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(cNorm, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(cUv, 2));
    g.setAttribute("own", new THREE.Float32BufferAttribute(cOwn, 4));
    g.setIndex(cIdx);
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false, alphaTest: 0.36 });
    const mine = attribute("own", "vec4") as unknown as THREE.Node<"vec4">;
    const coord = uv();
    const beat = o.time.mul(mine.y.mul(0.35).add(0.72)).add(mine.y.mul(TAU * 3));
    const sway = vec3(sin(beat).mul(0.14), 0, sin(beat.mul(0.81).add(1.4)).mul(0.11)).mul(mine.x);
    const ripple = vec3(sin(beat.mul(1.7).add(mine.z.mul(2.1))).mul(0.025), 0, 0).mul(coord.y);
    m.positionNode = positionGeometry.add(sway).add(ripple);

    // Feathered hanging moss strands using noise-modulated vertical filaments
    m.opacityNode = Fn(() => {
      const n1 = texture(o.noise, vec2(coord.x.mul(3.4).add(mine.w.mul(7)), coord.y.mul(1.6).add(mine.y.mul(5))));
      const n2 = texture(o.noise, vec2(coord.x.mul(8.5).add(mine.y.mul(3)), coord.y.mul(2.8).add(mine.w.mul(4))));
      const edge = float(1).sub(abs(coord.x.mul(2).sub(1)));
      const tipFade = smoothstep(1.0, 0.72, coord.y);
      const strands = n1.r.mul(0.55).add(n2.g.mul(0.45));
      return clamp(edge.mul(1.55).mul(tipFade).mul(strands.add(0.28)), 0, 1);
    })();

    m.colorNode = Fn(() => {
      const place = positionWorld;
      const n = normalize(attribute("normal", "vec3") as unknown as Vec3).toVar();
      const grain = texture(o.noise, vec2(coord.x.mul(4.0).add(mine.w.mul(3)), coord.y.mul(3.5).add(mine.y.mul(5))));
      const sageDark = vec3(0.095, 0.145, 0.062);
      const sageLight = vec3(0.21, 0.265, 0.135);
      const col = mix(sageDark, sageLight, grain.b.mul(0.55).add(coord.y.mul(0.25)).add(mine.w.mul(0.2)));
      const sunny = o.shade.onThing(place as unknown as Vec3, n as unknown as Vec3, 6).mul(o.shade.past(vec2(place.x, place.z) as unknown as THREE.Node<"vec2">));
      const viewDir = normalize(place.sub(cameraPosition));
      const rim = pow(clamp(dot(viewDir, o.sun), 0, 1), 2.5).mul(0.65);
      const lit = col.mul(o.sunTint.mul(max(dot(n, o.sun), 0).mul(0.65).add(0.25).add(rim)).mul(sunny).add(o.shadeTint.mul(0.85)));
      return vec4(o.air(lit as unknown as Vec3, place as unknown as Vec3), 1);
    })();
    const mesh = new THREE.Mesh(g, m);
    mesh.name = "place-vines-curtains";
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(g, m);
  }

  return {
    object: group,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

function clampNum(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
