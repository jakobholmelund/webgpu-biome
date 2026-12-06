// TSL helpers shared by WebGPU renderers.

import * as THREE from "three/webgpu";
import { Fn, dot, float, fract, mix, texture, uniform, vec2, vec4, wgslFn } from "three/tsl";

const IS_DEV = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);

export const BENCH = IS_DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("bench");
export const uBenchEager = uniform(0);
export const benchGate = (cond: THREE.Node<"bool">): THREE.Node<"bool"> =>
  BENCH ? cond.or(uBenchEager.greaterThan(0.5)) : cond;

export const typedWgslFn = <R extends "float" | "vec2" | "vec3" | "vec4">(code: string) =>
  wgslFn(code) as unknown as (...args: unknown[]) => THREE.Node<R>;

export const hash21Tsl = Fn(([pIn]: [THREE.Node<"vec2">]) => {
  const p = fract(pIn.mul(vec2(123.34, 456.21))).toVar();
  p.addAssign(dot(p, p.add(45.32)));
  return fract(p.x.mul(p.y));
});

/** Exact 4-bilinear-tap cubic B-spline filter (safe on non-mipmapped SDFs). */
export function smoothFieldTsl(
  tex: THREE.DataTexture,
  uvNode: THREE.Node<"vec2">,
  uSdfSize: THREE.Node<"vec2">,
) {
  const cubic = (v: THREE.Node<"float">) => {
    const n = vec4(1, 2, 3, 4).sub(v).toVar();
    const s = n.mul(n).mul(n).toVar();
    const x = s.x;
    const y = s.y.sub(s.x.mul(4));
    const z = s.z.sub(s.y.mul(4)).add(s.x.mul(6));
    const w = float(6).sub(x).sub(y).sub(z);
    return vec4(x, y, z, w).div(6);
  };
  const st = uvNode.mul(uSdfSize).sub(0.5).toVar();
  const f = fract(st).toVar();
  const base = st.sub(f).toVar();
  const xc = cubic(f.x).toVar();
  const yc = cubic(f.y).toVar();
  const c = vec4(base.x, base.x, base.y, base.y).add(vec4(-0.5, 1.5, -0.5, 1.5)).toVar();
  const sum = vec4(xc.x.add(xc.y), xc.z.add(xc.w), yc.x.add(yc.y), yc.z.add(yc.w)).toVar();
  const off = vec4(xc.y, xc.w, yc.y, yc.w).div(sum);
  const at = c.add(off).div(vec4(uSdfSize.x, uSdfSize.x, uSdfSize.y, uSdfSize.y)).toVar();
  const a = texture(tex, vec2(at.x, at.z)).level(float(0));
  const b = texture(tex, vec2(at.y, at.z)).level(float(0));
  const cc = texture(tex, vec2(at.x, at.w)).level(float(0));
  const d = texture(tex, vec2(at.y, at.w)).level(float(0));
  const sx = sum.x.div(sum.x.add(sum.y));
  const sy = sum.z.div(sum.z.add(sum.w));
  return mix(mix(d, cc, sx), mix(b, a, sx), sy);
}

export function makeDummyRgbaTex(): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Fine mineral/sand/gravel grain procedural noise. */
export const wgslSandGrainFn = typedWgslFn<"vec2">(`
  fn wgsl_sand_grain(p: vec2f) -> vec2f {
    var acc: f32 = 0.0;
    for (var o: i32 = 0; o < 2; o++) {
      let q = p * select(250.0, 700.0, o == 1);
      let c = floor(q);
      let f = q - c;
      let u = f * f * (3.0 - 2.0 * f);
      let ci = vec2i(c);
      var v: f32 = 0.0;
      for (var k: i32 = 0; k < 4; k++) {
        let ox = k & 1;
        let oy = k >> 1u;
        var h: u32 = ((u32(ci.x + ox) * 0x9E3779B1u) ^ (u32(ci.y + oy) * 0x85EBCA77u)) ^ ((u32(o) + 3u) * 0xC2B2AE3Du);
        h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
        h = (h ^ (h >> 12u)) * 0x297A2D39u;
        h = h ^ (h >> 15u);
        let wx = select(1.0 - u.x, u.x, ox == 1);
        let wy = select(1.0 - u.y, u.y, oy == 1);
        v += (f32(h >> 8u) / 16777216.0) * wx * wy;
      }
      acc += (v - 0.5) * select(1.3, 0.7, o == 1);
    }
    let q2 = p * 420.0;
    let c2 = floor(q2);
    let ci2 = vec2i(c2);
    var h2: u32 = (u32(ci2.x) * 0x85EBCA77u) ^ (u32(ci2.y) * 0x9E3779B1u);
    h2 = (h2 ^ (h2 >> 15u)) * 0x2C1B3C6Du;
    h2 = (h2 ^ (h2 >> 12u)) * 0x297A2D39u;
    h2 = h2 ^ (h2 >> 15u);
    let rnd = f32(h2 >> 8u) / 16777216.0;
    let speck = smoothstep(0.955, 0.995, rnd) * (1.0 - smoothstep(0.18, 0.46, length(q2 - c2 - 0.5)));
    return vec2f(acc, speck);
  }
`);

export const SAND_GRAIN = 0.3;
export const SAND_SPECK = 0.16;

export interface SwappableTexture {
  at(uv: THREE.Node<"vec2">): THREE.TextureNode;
  set(next: THREE.Texture): void;
}

export function swappableTexture(first: THREE.Texture): SwappableTexture {
  const base = texture(first);
  return {
    at: (uv) => texture(base, uv),
    set(next) {
      base.value = next;
    },
  };
}

export const textureKind = (t: THREE.Texture | null): string =>
  t ? [(t as { isDataArrayTexture?: boolean }).isDataArrayTexture ? "array" : "2d", t.format, t.type, t.minFilter, t.magFilter].join(":") : "none";
