// A made ground on the graphics card: as textures any material of three.js takes, or, looked at from near by, as a
// surface with its true depth: a leaf hides what lies behind it, and the low sun lays its shadow over the next.

import * as THREE from "three/webgpu";
import { Break, Fn, If, Loop, clamp, dFdx, dFdy, float, int, length, log2, max, min, mix, normalize, pow, saturate, select, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import { GROUND_KINDS, type GroundKind } from "./field.ts";
import type { GroundScan } from "./finish.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** What lies there as a sheet, with air under its edges. */
const SHEETS = GROUND_KINDS.map((k) => (["leaf", "grass", "shell", "moss", "needle"] as GroundKind[]).includes(k));

export interface GroundTextures {
  /** Points a side. */
  readonly n: number;
  /** How wide the ground lies, and how far its lowest point is under its highest (m). */
  readonly size: THREE.UniformNode<"float", number>; readonly depth: THREE.UniformNode<"float", number>;
  /** sRGB, no light in it. Lay it `size` metres wide. */
  readonly color: THREE.DataTexture;
  /** Tangent space, y up the picture. */
  readonly normal: THREE.DataTexture;
  /** Openness to the sky (occlusion) in red, roughness in green, metalness (none) in blue: as glTF has them. Alpha: it is a leaf or the like, thin, with air under it. */
  readonly surface: THREE.DataTexture;
  /** 0 its lowest point, 1 its highest. */
  readonly height: THREE.DataTexture;
  /** The same under the names a `MeshStandardMaterial` has for them: `new MeshStandardNodeMaterial(textures.maps)`. */
  readonly maps: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture; aoMap: THREE.Texture; roughness: number; metalness: number };
  /** Puts another ground of as many points in their place: the materials that have them go on as they are. */
  set(scan: GroundScan): void;
  dispose(): void;
}

/** The ground as textures. `repeat`: how many times it lies across a mesh whose uv runs from 0 to 1. */
export function groundTextures(scan: GroundScan, { repeat = 1, anisotropy = 8 }: { repeat?: number; anisotropy?: number } = {}): GroundTextures {
  const { n } = scan, color = new Uint8Array(n * n * 4).fill(255), normal = new Uint8Array(n * n * 4).fill(255), surface = new Uint8Array(n * n * 4), height = new Uint16Array(n * n);
  const made = (data: Uint8Array | Uint16Array, one = false, space: string = THREE.NoColorSpace): THREE.DataTexture => {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, n, n, one ? THREE.RedFormat : THREE.RGBAFormat, one ? THREE.HalfFloatType : THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
    t.anisotropy = anisotropy; t.colorSpace = space;
    return t;
  };
  const c = made(color, false, THREE.SRGBColorSpace), b = made(normal), s = made(surface), h = made(height, true), size = uniform(scan.size), depth = uniform(scan.depth);
  const set = (from: GroundScan): void => {
    if (from.n !== n) throw new Error(`ground: ${from.n} points a side do not go into textures of ${n}`);
    // (A texture's first row is the foot of its picture.)
    for (let y = 0; y < n; y++) for (let x = 0, i = y * n, o = (n - 1 - y) * n; x < n; x++, i++, o++) {
      for (let k = 0; k < 3; k++) { color[o * 4 + k] = from.color[i * 3 + k]; normal[o * 4 + k] = from.normal[i * 3 + k]; }
      surface[o * 4] = from.open[i]; surface[o * 4 + 1] = from.roughness[i]; surface[o * 4 + 3] = SHEETS[from.kind[i]] ? 255 : 0;
      height[o] = THREE.DataUtils.toHalfFloat(from.height[i]);
    }
    size.value = from.size; depth.value = from.depth;
    for (const t of [c, b, s, h]) t.needsUpdate = true;
  };
  set(scan);
  return {
    n, size, depth, color: c, normal: b, surface: s, height: h, set,
    maps: { map: c, normalMap: b, roughnessMap: s, aoMap: s, roughness: 1, metalness: 0 },
    dispose() { for (const t of [c, b, s, h]) t.dispose(); },
  };
}

export interface GroundRelief {
  /** Where the eye meets level ground (m): the ground's highest points reach up to there, the rest lies under it. */
  xz: Vec2;
  /** From the eye to that place, in the world's axes (y up). It need not be of length one. */
  view: Vec3;
  /** Towards the sun, if the shadows its light throws within the ground are wanted. */
  sun?: Vec3;
  /** How many looks at most until the eye meets the ground (96), and until the light has left it (18). */
  steps?: number; shadowSteps?: number;
}
export interface GroundSeen {
  /** Linear. */
  color: Vec3;
  /** In the world's axes, y up. */
  normal: Vec3;
  roughness: Float;
  /** How open to the sky it is, 0..1. */
  open: Float;
  /** How much of the sun reaches it, 0..1 (1 without `sun`). */
  sunlit: Float;
  /** How far under its highest point it lies (m), and where. */
  deep: Float; at: Vec2;
}

/**
 * What the eye meets of a made ground, for a fragment shader: the ray from the eye is followed down into it. For level
 * ground looked at from near by; from further off, or on a hillside, `maps` or `layGrounds` do as well and cost less.
 */
export function seeGround(t: GroundTextures, { xz, view, sun, steps = 96, shadowSteps = 18 }: GroundRelief): GroundSeen {
  const { n } = t, per = float(1).div(t.size), deep = t.depth.mul(per);
  // (v runs up the picture, which is away from +z.)
  const uvOf = (p: Vec2): Vec2 => vec2(p.x.mul(per), p.y.mul(per.negate()));
  const uv = uvOf(xz).toVar(), dx = dFdx(uv).toVar(), dy = dFdy(uv).toVar();
  const lod = log2(max(max(length(dx), length(dy)).mul(n), 1e-3)).toVar(), high = (p: Vec2, blur = 0): Float => texture(t.height, p).level(max(lod, blur)).r as unknown as Float;
  // How far along the ground the ray goes while it falls from the highest point to the lowest.
  const way = view.xz.div(max(view.y.negate(), length(view).mul(0.06))).toVar(), across = vec2(way.x, way.y.negate()).mul(deep).toVar();
  // (Straight down one look would do; aslant, one for each point it passes, up to `steps`.)
  const many = clamp(length(across).mul(n).mul(0.95).div(pow(float(2), max(lod, 0))), 4, steps).toVar(), hop = float(1).div(many).toVar();
  const found = Fn(() => {
    const at = float(0).toVar(), before = float(0).toVar(), over = float(0).toVar(), overBefore = float(0).toVar();
    Loop({ start: int(0), end: int(many).add(1), type: "int", condition: "<" }, () => {
      over.assign(high(uv.add(across.mul(at))).sub(float(1).sub(at)));
      If(over.greaterThanEqual(0), () => { Break(); });
      before.assign(at); overBefore.assign(over);
      at.assign(min(at.add(hop), 1));
    });
    // Between the last look over the ground and the first under it: closer in, six times.
    const a = before.toVar(), b = at.toVar(), da = overBefore.toVar(), db = max(over, 1e-5).toVar();
    Loop(6, () => {
      const m = mix(a, b, clamp(da.negate().div(max(db.sub(da), 1e-5)), 0.25, 0.75)).toVar(), d = high(uv.add(across.mul(m))).sub(float(1).sub(m)).toVar();
      If(d.greaterThanEqual(0), () => { b.assign(m); db.assign(d); }).Else(() => { a.assign(m); da.assign(d); });
    });
    return b;
  })().toVar();
  const at = uv.add(across.mul(found)).toVar();
  // Where the ray meets not a top but a side, a height map knows nothing of what is there. Under the edge of a leaf it is
  // dark. A stone goes on: its face as it is on this side of its top, turning down and away from the light.
  // (Seen from the front or edge on, a side is where the ground rises steeply, whichever way.)
  const climb = (e: number, blur: number) => vec2(high(at.add(vec2(e, 0)), blur).sub(high(at.sub(vec2(e, 0)), blur)), high(at.add(vec2(0, e)), blur).sub(high(at.sub(vec2(0, e)), blur)));
  const rise = length(climb(1.5 / n, 0)).mul(deep).div(3 / n), uphill = climb(3 / n, 1.5).toVar(), ahead = uphill.div(max(length(uphill), 1e-6)).toVar(), toward = ahead.mul(1.5 / n).toVar();
  const thin = texture(t.surface, at.add(toward.mul(1.6))).level(float(0)).a.toVar(), side = smoothstep(mix(float(1.9), float(1.4), thin), mix(float(4.4), float(3.6), thin), rise).toVar();
  const under = side.mul(thin).toVar(), belly = side.mul(thin.oneMinus()).toVar(), below = max(high(at.add(ahead.mul(4 / n)), 1.5).sub(float(1).sub(found)), 0).mul(t.depth).toVar(), turned = saturate(below.div(0.035)).mul(belly).toVar();
  const seenAt = at.add(ahead.mul(belly).mul(below.mul(per).add(2.5 / n))).toVar(), look = (map: THREE.Texture) => texture(map, seenAt).grad(dx, dy);
  const lean = look(t.normal).xyz.mul(2).sub(1).toVar(), more = look(t.surface).toVar(), top = normalize(vec3(lean.x, max(lean.z, 0.05), lean.y.negate()));
  let sunlit: Float = float(1);
  if (sun) {
    const s = normalize(sun).toVar(), run = vec2(s.x, s.z.negate()).div(max(s.y, 0.05)).mul(deep).toVar(), here = float(1).sub(found).toVar();
    // (From a stone's side it starts a little way out, or the stone's own next point would shade it.)
    const from = at.sub(ahead.mul(belly).mul(3.5 / n)).toVar();
    sunlit = Fn(() => {
      const light = float(1).toVar(), up = float(0.012).toVar();
      Loop(shadowSteps, () => {
        If(here.add(up).greaterThan(1).or(light.lessThan(0.02)), () => { Break(); });
        const under = high(from.add(run.mul(up))).sub(here.add(up).add(0.004));
        // (Its edge is the softer the further off what throws it stands: the sun is not a point.)
        light.assign(min(light, float(1).sub(saturate(under.div(up.mul(0.16).add(0.012))))));
        up.assign(up.mul(1.22).add(0.008));
      });
      return select(s.y.greaterThan(0), light, float(0));
    })().toVar();
  }
  return {
    color: look(t.color).rgb.mul(under.mul(0.7).oneMinus()) as unknown as Vec3,
    normal: normalize(top.add(vec3(ahead.x.negate(), turned.mul(-1.1).add(0.3), ahead.y).mul(belly.mul(1.6)))),
    roughness: more.g as unknown as Float, open: more.r.mul(under.mul(0.6).oneMinus()).mul(turned.mul(0.8).oneMinus()) as unknown as Float,
    sunlit: sunlit.mul(under.mul(0.85).oneMinus()).mul(turned.mul(0.9).oneMinus()), deep: found.mul(t.depth), at: xz.add(way.mul(found).mul(t.depth)),
  };
}
