// What a triangle's corners hand on to its dots, packed small: several numbers in one whole number, told once a triangle.

import type * as THREE from "three/webgpu";
import { abs, clamp, float, max, normalize, packHalf2x16, packSnorm2x16, select, shiftRight, uint, unpackHalf2x16, unpackSnorm2x16, uvec4, varying, vec2, vec3 } from "three/tsl";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type UInt = THREE.Node<"uint">;

/** Four whole numbers handed on as the triangle's first corner has them, the same at every dot of it. */
export function once(name: string, x: UInt, y: UInt = uint(0), z: UInt = uint(0), w: UInt = uint(0)): { x: UInt; y: UInt; z: UInt; w: UInt } {
  const told = varying(uvec4(x, y, z, w), name) as unknown as { setInterpolation(type: "flat", of: "first"): void; x: UInt; y: UInt; z: UInt; w: UInt };
  told.setInterpolation("flat", "first");
  return told;
}

/** Two numbers of half precision in one: eleven bits of each, whatever its size. */
export const packHalves = (a: Float, b: Float): UInt => packHalf2x16(vec2(a, b)) as unknown as UInt;
export const unpackHalves = (v: UInt): Vec2 => (unpackHalf2x16(v) as unknown as Vec2).toConst() as unknown as Vec2;

/** Three numbers from 0 to 1 in steps of 1/1023, and `more` (0 to 3) in the two bits left, which are the top ones. */
export const packTens = (v: Vec3, more: UInt): UInt => {
  const n = clamp(v, 0, 1).mul(1023).add(0.5);
  return uint(n.x).bitOr(uint(n.y).shiftLeft(uint(10))).bitOr(uint(n.z).shiftLeft(uint(20))).bitOr(more.shiftLeft(uint(30)));
};
export const unpackTens = (v: UInt): Vec3 =>
  vec3(float(v.bitAnd(uint(1023))), float(shiftRight(v, uint(10)).bitAnd(uint(1023))), float(shiftRight(v, uint(20)).bitAnd(uint(1023)))).div(1023).toConst() as unknown as Vec3;

const signs = (p: Vec2): Vec2 => vec2(select(p.x.greaterThanEqual(0), float(1), float(-1)), select(p.y.greaterThanEqual(0), float(1), float(-1)));

/** A direction of length 1, to a two hundredth of a degree: its place on an octahedron, unfolded to a square. */
export const packDirection = (n: Vec3): UInt => {
  const p = n.xy.div(abs(n.x).add(abs(n.y)).add(abs(n.z))).toConst() as unknown as Vec2;
  return packSnorm2x16(select(n.z.greaterThanEqual(0), p, vec2(1).sub(abs(p.yx)).mul(signs(p)))) as unknown as UInt;
};
export const unpackDirection = (v: UInt): Vec3 => {
  const p = (unpackSnorm2x16(v) as unknown as Vec2).toConst() as unknown as Vec2;
  const z = float(1).sub(abs(p.x)).sub(abs(p.y)).toConst();
  return normalize(vec3(p.sub(signs(p).mul(max(z.negate(), 0))), z)).toConst() as unknown as Vec3;
};
