// The ground from pictures: seven layers (leaf litter, needles, moss, a path, a meadow's thatch, a pond's edge, soil),
// each its colour, its height, its relief, how rough it is and how open to the sky, in two texture arrays. A host says how
// much of each lies at a place, and `lay` lays them into each other by their heights: leaves fill the hollows of the path,
// stones stand out of the mud. No layer shows its tile: every one is laid twice, by drifts of a stride or two.
//
//   const scans = await loadGroundScans();
//   const at = scans.lay({ xz, share: [litter, needles, moss, path, thatch, shore, soil], noise });
//   material.colorNode = at.color.mul(light(at.normal)).mul(at.open);
//
// Or grounds of your own, made by a `GroundMaker`: `layGrounds([meadow, path, scree])`, as many as you like.

import * as THREE from "three/webgpu";
import { dFdx, dFdy, dot, float, floor, fract, int, max, mix, normalize, pow, select, sin, smoothstep, sqrt, texture, vec2, vec3, vec4 } from "three/tsl";
import { freedOnceUploaded } from "./floor-scans.ts";
import { type GroundScan, type PackedGround, packLayer } from "./ground-maker/finish.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

/** The layers, in the order `share` counts them. */
export const GROUND_LAYERS = ["oak-litter", "needles", "moss", "path", "thatch", "shore", "soil"] as const;
export type GroundLayer = (typeof GROUND_LAYERS)[number];
/** How wide a layer's picture lies (m): what makes its leaves and stones their own size. */
const TILE: Readonly<Record<GroundLayer, number>> = { "oak-litter": 1.25, needles: 1.2, moss: 0.9, path: 1.5, thatch: 1.35, shore: 1.6, soil: 1.1 };

const urls = {
  "oak-litter": [new URL("./assets/ground/oak-litter.albedo.avif", import.meta.url), new URL("./assets/ground/oak-litter.normal.avif", import.meta.url)],
  needles: [new URL("./assets/ground/needles.albedo.avif", import.meta.url), new URL("./assets/ground/needles.normal.avif", import.meta.url)],
  moss: [new URL("./assets/ground/moss.albedo.avif", import.meta.url), new URL("./assets/ground/moss.normal.avif", import.meta.url)],
  path: [new URL("./assets/ground/path.albedo.avif", import.meta.url), new URL("./assets/ground/path.normal.avif", import.meta.url)],
  thatch: [new URL("./assets/ground/thatch.albedo.avif", import.meta.url), new URL("./assets/ground/thatch.normal.avif", import.meta.url)],
  shore: [new URL("./assets/ground/shore.albedo.avif", import.meta.url), new URL("./assets/ground/shore.normal.avif", import.meta.url)],
  soil: [new URL("./assets/ground/soil.albedo.avif", import.meta.url), new URL("./assets/ground/soil.normal.avif", import.meta.url)],
} satisfies Record<GroundLayer, [URL, URL]>;

/** A picture's file. One that does not come, or breaks off, is asked for once more. */
async function fileAt(url: URL): Promise<Blob> {
  for (let last = false; ; last = true) {
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
      return await answer.blob();
    } catch (why) { if (last) throw why; }
    await new Promise((r) => setTimeout(r, 1200));
  }
}
async function texels(url: URL, size: number, into: Uint8Array): Promise<void> {
  const picture = await createImageBitmap(await fileAt(url), { premultiplyAlpha: "none", colorSpaceConversion: "none", resizeWidth: size, resizeHeight: size, resizeQuality: "high" });
  const ctx = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(picture, 0, 0);
  picture.close();
  into.set(ctx.getImageData(0, 0, size, size).data);
}

export interface GroundLay {
  /** The place (m). */
  xz: Vec2;
  /** How much of each layer lies there, in the order of `GROUND_LAYERS` (or of what `layGrounds` was given): 0 none, 1 all it can. They need not add up to one. */
  share: readonly Float[];
  /** Any tileable noise with four unlike channels (`noiseTexture()` of webgpu-stage). */
  noise: THREE.Texture;
  /** How far one layer runs into the next, in heights: 0 a cut line, 1 a haze (0.22). */
  soft?: number;
}
export interface GroundThere {
  /** Its colour (linear). */
  color: Vec3;
  /** Its relief as a normal over level ground (y up): lean it with the ground's own. */
  normal: Vec3;
  /** How high it lies in its layer, 0..1. */
  height: Float;
  roughness: Float;
  /** How open to the sky it is, 0..1: what lies between two leaves is not. */
  open: Float;
}
export interface GroundScans {
  /** Colour (sRGB) with the height in alpha; relief (x, y), roughness, openness. A layer to a slice. */
  albedo: THREE.DataArrayTexture;
  normal: THREE.DataArrayTexture;
  /** For a fragment shader. Call it once in a material: it is ten to a dozen looks at the textures. */
  lay(o: GroundLay): GroundThere;
  /** One look at a layer: its colour (linear), and how high it lies (a). For what stands in the ground and has some of it on. For a fragment shader. */
  colorOf(layer: Float, xz: Vec2): Vec4;
  /** One look at how high a layer lies (0..1): for a shadow it throws, or a wheel's track. */
  heightOf(layer: Float, xz: Vec2): Float;
  dispose(): void;
}

/** The ground's pictures, on the card once drawn. `size`: 1024 as they were made, 512 for a phone (a quarter of the memory: 20 MB). */
export async function loadGroundScans(size = 1024): Promise<GroundScans> {
  const n = GROUND_LAYERS.length, bytes = size * size * 4;
  const data = [new Uint8Array(bytes * n), new Uint8Array(bytes * n)];
  await Promise.all(GROUND_LAYERS.flatMap((id, i) => urls[id].map((url, k) => texels(url, size, data[k].subarray(i * bytes, (i + 1) * bytes)))));
  return layersOf(data, size, GROUND_LAYERS.map((id) => TILE[id]));
}

/**
 * Grounds of your own as such layers, laid into each other by their heights: made ones (`GroundMaker`), ones from
 * photographs, or ones packed before (`packLayer`). All must have as many points a side; each keeps its own width.
 */
export function layGrounds(scans: readonly (GroundScan | PackedGround)[]): GroundScans {
  const size = scans[0]?.n ?? 0, bytes = size * size * 4;
  if (!size) throw new Error("ground: no grounds to lay");
  if (scans.some((s) => s.n !== size)) throw new Error(`ground: layers of ${[...new Set(scans.map((s) => s.n))].join(" and ")} points a side cannot lie in one texture: make them alike`);
  const data = [new Uint8Array(bytes * scans.length), new Uint8Array(bytes * scans.length)];
  scans.forEach((s, i) => { const { albedo, normal } = "albedo" in s ? s : packLayer(s); data[0].set(albedo, i * bytes); data[1].set(normal, i * bytes); });
  return layersOf(data, size, scans.map((s) => s.size));
}

/** `data`: what `GroundScans.albedo` and `.normal` hold, a layer after the other; `wide`: how wide each lies (m). */
function layersOf(data: Uint8Array[], size: number, wide: readonly number[]): GroundScans {
  const n = wide.length;
  const [albedo, normal] = data.map((d) => {
    const t = new THREE.DataArrayTexture(d as Uint8Array<ArrayBuffer>, size, size, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return freedOnceUploaded(t);
  });
  const tiles = wide.map((w) => 1 / w);
  /** The layer's own scale, by its number. */
  const scaleOf = (layer: Float): Float => tiles.reduceRight<Float>((rest, s, i) => (i === tiles.length - 1 ? float(s) : select(layer.lessThan(i + 0.5), float(s), rest)), float(tiles[0]));

  const lay = ({ xz, share, noise, soft = 0.22 }: GroundLay): GroundThere => {
    if (share.length !== n) throw new Error(`ground: ${share.length} shares for ${n} layers`);
    const dx = dFdx(xz).toVar(), dy = dFdy(xz).toVar();
    // The three layers there is most of. (More than three never show at one place.)
    const best = vec3(0, 0, 0).toVar(), which = vec3(0, 0, 0).toVar();
    share.forEach((s, i) => {
      const v = s.toVar(), id = float(i);
      const first = v.greaterThan(best.x), second = v.greaterThan(best.y), third = v.greaterThan(best.z);
      which.assign(select(first, vec3(id, which.x, which.y), select(second, vec3(which.x, id, which.y), select(third, vec3(which.x, which.y, id), which))));
      best.assign(select(first, vec3(v, best.x, best.y), select(second, vec3(best.x, v, best.y), select(third, vec3(best.x, best.y, v), best))));
    });
    // Which two layings a place lies between: patches of a stride or two, each its own turn of the same picture.
    const drift = texture(noise, xz.div(13.7)).level(float(0)), k = drift.r.mul(0.6).add(drift.b.mul(0.4)).mul(9).toVar();
    const one = floor(k), part = fract(k);
    const off = (i: Float) => fract(sin(vec2(i.mul(3.17), i.mul(7.31))).mul(43.7));
    const offA = off(one).toVar(), offB = off(one.add(1)).toVar();
    const look = (layer: Float) => {
      const s = scaleOf(layer).toVar(), id = int(layer), uv = xz.mul(s), gx = dx.mul(s), gy = dy.mul(s);
      const get = (t: THREE.DataArrayTexture, o: Vec2) => texture(t, uv.add(o)).depth(id).grad(gx, gy) as unknown as Vec4;
      const a = get(albedo, offA).toVar(), b = get(albedo, offB).toVar();
      // (Where one laying meets the other, what lies higher shows: a leaf is whole on one side of the seam.)
      const t = smoothstep(0.35, 0.65, part.add(b.a.sub(a.a).mul(0.35))).toVar();
      return { colour: mix(a, b, t), relief: mix(get(normal, offA), get(normal, offB), t) };
    };
    const layers = [which.x, which.y, which.z].map((l) => { const { colour, relief } = look(l); return { colour: colour.toVar(), relief: relief.toVar() }; });
    const up = (a: Float) => a.sub(0.25).div(0.75);
    const stands = layers.map((l, i) => { const w = [best.x, best.y, best.z][i]; return select(w.greaterThan(0.004), w.mul(1.35).add(up(l.colour.a)), float(-1)).toVar(); });
    const top = max(stands[0], max(stands[1], stands[2])).sub(soft).toVar();
    const parts = stands.map((h) => max(h.sub(top), 0).toVar());
    const sum = parts[0].add(parts[1]).add(parts[2]).add(1e-4);
    const colour = layers[0].colour.mul(parts[0]).add(layers[1].colour.mul(parts[1])).add(layers[2].colour.mul(parts[2])).div(sum).toVar();
    const relief = layers[0].relief.mul(parts[0]).add(layers[1].relief.mul(parts[1])).add(layers[2].relief.mul(parts[2])).div(sum).toVar();
    const lean = relief.xy.sub(0.5).mul(2);
    return {
      color: pow(max(colour.rgb, vec3(0.002)), vec3(2.2)),
      normal: normalize(vec3(lean.x, sqrt(max(float(0.05), float(1).sub(dot(lean, lean)))), lean.y.negate())),
      height: up(colour.a),
      roughness: relief.z,
      open: up(relief.w),
    };
  };
  return {
    albedo, normal, lay,
    colorOf: (layer, xz) => {
      const s = scaleOf(layer).toVar(), seen = (texture(albedo, xz.mul(s)).depth(int(layer)).grad(dFdx(xz).mul(s), dFdy(xz).mul(s)) as unknown as Vec4).toVar();
      return vec4(pow(max(seen.rgb, vec3(0.002)), vec3(2.2)), up1(seen.a));
    },
    heightOf: (layer, xz) => up1(texture(albedo, xz.mul(scaleOf(layer))).depth(int(layer)).level(float(0)).a),
    dispose() { albedo.dispose(); normal.dispose(); },
  };
}
const up1 = (a: Float) => a.sub(0.25).div(0.75);
