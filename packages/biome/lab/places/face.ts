// Bare rock where the land is too steep for soil. The grounds are pictures from above, and down a wall they run out into
// streaks or into black; this is a picture of a rock's face, seen from the side: from the two sides that face it most.

import * as THREE from "three/webgpu";
import { abs, dFdx, dFdy, dot, float, max, mix, normalize, pow, sign, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { type RockScanId, rockPictureUrl } from "webgpu-rocks";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export interface FaceOf {
  /** Which of the rocks' faces, how wide its picture lies (m), and its colour on the whole (linear). */
  rock: RockScanId; wide: number; tone: readonly [number, number, number];
  /** From how upright on (the ground's normal, y) there is some of it, and nothing but it. */
  from: number; to: number;
  /** Moss on it: its colour (linear), and how much of the rock it takes (0..1). */
  moss?: { tone: readonly [number, number, number]; much: number };
}
export interface FaceThere { color: Vec3; normal: Vec3; /** How open to the sky: a crack is not. */ open: Float; /** How wet: water seeps down it in stripes. */ wet: Float }
export interface Face {
  /** Where the coordinates' slopes are taken: call it outside any `If`. */
  at(p: Vec3): { x: Vec3; y: Vec3 };
  /** Nine looks (six at the pictures, three at the noise): call it where there is any. */
  look(p: Vec3, up: Vec3, by: { x: Vec3; y: Vec3 }, noise: THREE.Texture): FaceThere;
  dispose(): void;
}

async function picture(url: string, srgb: boolean): Promise<THREE.Texture> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  const t = new THREE.Texture(await createImageBitmap(await answer.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export async function loadFace(o: FaceOf): Promise<Face> {
  const [albedo, relief] = await Promise.all([picture(rockPictureUrl(o.rock, "albedo"), true), picture(rockPictureUrl(o.rock, "normal"), false)]);
  // (The pictures' rows run down, so a place's height is taken the other way about.)
  const south = (v: Vec3) => vec2(v.x, v.y.negate()) as unknown as Vec2, east = (v: Vec3) => vec2(v.z, v.y.negate()) as unknown as Vec2;
  return {
    at: (p) => ({ x: dFdx(p).toVar() as unknown as Vec3, y: dFdy(p).toVar() as unknown as Vec3 }),
    look(p, up, by, noise) {
      const get = (t: THREE.Texture, side: (v: Vec3) => Vec2, k: number, off: number) => texture(t, side(p).mul(k).add(off)).grad(side(by.x).mul(k), side(by.y).mul(k)) as unknown as Vec4;
      const lean = (v: Vec4) => v.xy.mul(2).sub(1) as unknown as Vec2, light = (v: Vec4) => dot(v.rgb, vec3(0.2126, 0.7152, 0.0722)).div(0.105) as unknown as Float;
      const share = pow(abs(up.x), 4).div(pow(abs(up.x), 4).add(pow(abs(up.z), 4)).add(1e-5)).toVar(), k = 1 / o.wide;
      const large = mix(light(get(albedo, south, k, 0)), light(get(albedo, east, k, 0.37)), share).toVar();
      const a = lean(get(relief, south, k, 0)).toVar(), b = lean(get(relief, east, k, 0.37)).toVar(), c = lean(get(relief, south, k * 4.3, 0.61)).mul(0.5).toVar(), fine = light(get(albedo, south, k * 4.3, 0.61)).toVar();
      // (What leans across in the picture leans along the wall, whichever way that faces.)
      const across = vec3(a.x.add(c.x).mul(float(1).sub(share)), mix(a.y, b.y, share).add(c.y), b.x.mul(share)), seep = texture(noise, vec2(p.x.add(p.z).div(5.3), p.y.div(47))).level(float(0)) as unknown as Vec4, broad = texture(noise, vec2(p.x.add(p.z.mul(0.7)), p.y).div(9.7)).level(float(0)) as unknown as Vec4;
      const wet = smoothstep(0.5, 0.68, seep.g.mul(0.8).add(broad.r.mul(0.25))).toVar(), stone = pow(max(large, 0.02), 1.25).mul(mix(float(1), fine, 0.6));
      // (Moss sits on the ledges and in the cracks, in patches along the wall and not in stripes from above.)
      const patchy = texture(noise, vec2(p.x.sub(p.z.mul(0.7)), p.y).div(2.3)).level(float(0)) as unknown as Vec4, green = o.moss ? smoothstep(0.62, 0.74, broad.g.mul(0.62).add(patchy.r.mul(0.34)).add(up.y.mul(0.28)).add(float(0.9).sub(large).mul(0.1)).add((o.moss.much - 0.5) * 0.4)).toVar() : float(0);
      const bare = vec3(...o.tone).mul(stone).mul(mix(vec3(0.72, 0.76, 0.74), vec3(1.2, 1.12, 1), broad.b)).mul(mix(float(1), float(0.6), wet));
      return {
        color: (o.moss ? mix(bare, vec3(...o.moss.tone).mul(fine.mul(0.8).add(0.25)).mul(mix(vec3(0.8, 0.95, 0.9), vec3(1.25, 1.1, 0.8), patchy.b)), green) : bare) as unknown as Vec3,
        normal: normalize(up.add(across.mul(vec3(sign(up.z).add(0.001), 1, sign(up.x).add(0.001)).mul(0.9)))) as unknown as Vec3,
        open: smoothstep(0.1, 0.9, large).mul(0.75).add(0.25) as unknown as Float, wet: wet.mul(0.55).mul(float(1).sub(green)) as unknown as Float,
      };
    },
    dispose() { albedo.dispose(); relief.dispose(); },
  };
}
