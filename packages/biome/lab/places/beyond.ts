// The range behind the range: other mountains, ten kilometres off, pale with all the air before them. They show in the gaps
// and over the low shoulders of the near ones and stay well under their summits, so that the eye has something to measure by.
//
// They are the near ones again, five times as large and so far off that they look half as big, turned over and set twice round
// the ring, so that their ridges and gullies are cut by water as those are. Whoever looks takes them with him as he does the
// sky (so far away nothing moves when one walks), so they are drawn once into a long picture of the whole ring: how each place
// of it falls, how far off it is, and where the line against the sky runs.

import * as THREE from "three/webgpu";
import { Fn, Loop, attribute, cameraPosition, clamp, cos, dot, float, fwidth, max, min, mix, normalize, positionLocal, select, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4 } from "three/tsl";
import { dice } from "webgpu-rocks/scanned";
import { pipelinesOf } from "webgpu-stage";
import type { SkylineOptions } from "./make.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;

/** How much one looks toward a low sun there (0..1). The haze before it is brighter than the sky higher up: more of it than there is would make a mountain shine. */
const toSun = (way: Vec3, sun: Vec3): Float => { const flat = (v: Vec3) => vec2(v.x, v.z).div(max(vec2(v.x, v.z).length(), 1e-3)); return smoothstep(0.2, 0.9, dot(flat(way), flat(sun))).mul(smoothstep(0.55, 0.25, sun.y)) as unknown as Float; };
/** Where a place stands for the air before it: what is a kilometre off here is a mountain three kilometres off, and the air should say so. Nothing within 420 m is moved. */
export const farther = (at: Vec3, sun: Vec3): Vec3 => { const way = at.sub(cameraPosition).toVar(), off = smoothstep(420, 1150, way.length()).mul(1.8).mul(toSun(way, sun).oneMinus()).add(1); return cameraPosition.add(vec3(way.x.mul(off), way.y, way.z.mul(off))) as unknown as Vec3; };

/** Dots round the picture and up it, and the lowest and highest it goes (height over distance). */
const WIDE = 6144, HIGH = 192, LOW = -0.008, TOP = 0.192;
/** Behind all else, before the end of what the camera sees (m). */
const OUT = 1780;
/** Which part of the near range it is made of (m from the middle), and how far off that then stands: this times its root. */
const FROM = 430, TO = 1330, AWAY = 300;

/** The near range: its heights (a picture of half floats), its rock (`createCrag`), where a place (x, z) lies in both, and the way to the sun at noon. */
export interface Near { heights: THREE.Texture; rock: THREE.Texture; inMap(xz: Vec2): Vec2; noon: Vec2 }

/** How these lie behind that range. `skyline`: how high it stands round about (height over distance, the whole way round in even steps from the north), `seed`: which of them, `faces`: which way the place opens (radians from the north, clockwise). */
function behindOf(skyline: Float32Array, seed: number, faces: number): { /** How far round they are turned (steps). */ turn: number; /** How much lower each is drawn than it stands (0..255). */ lower: Uint8Array } {
  const steps = skyline.length, wide = Math.round((14 / 360) * steps), wrap = (i: number) => ((i % steps) + steps) % steps;
  // Turned so that its summits stand in the gaps, above all in those one sees first.
  let turn = 0, best = -1;
  const first = Math.floor(dice(seed * 17 + 3)() * steps);
  for (let t = first; t < first + steps; t += 8) {
    let shows = 0;
    for (let i = 0; i < steps; i += 3) shows += Math.min(0.05, Math.max(0, 0.29 * skyline[wrap(t - 2 * i)] - skyline[i])) * (Math.cos((i / steps) * Math.PI * 2 - faces) > 0.76 ? 1 : 0.12);
    if (shows > best) { best = shows; turn = wrap(t); }
  }
  // How high it may stand: half as high as the near summits round about.
  const broad = (of: (i: number) => number) => { const most = new Float32Array(steps), out = new Float32Array(steps); for (let i = 0; i < steps; i++) for (let d = -wide; d <= wide; d++) most[i] = Math.max(most[i], of((i + d + steps) % steps)); for (let i = 0; i < steps; i++) { for (let d = -wide; d <= wide; d++) out[i] += most[(i + d + steps) % steps]; out[i] /= 2 * wide + 1; } return out; };
  const roof = broad((i) => skyline[i]), own = broad((i) => skyline[wrap(turn - 2 * i)] / 2);
  return { turn, lower: Uint8Array.from(roof, (v, i) => 255 * Math.min(1, Math.min(0.165, 0.52 * v) / Math.max(own[i], 0.02))) };
}

/** `become`: behind another range, once `near` has it. */
export function createBeyond(o: SkylineOptions, near: Near, skyline: Float32Array, seed = 1, faces = 0): { object: THREE.Mesh; /** Draws the picture, until it is drawn with the rock it is made of. */ draw(rock: boolean): void; become(skyline: Float32Array, seed?: number, faces?: number): void; dispose(): void } {
  const steps = skyline.length, turned = uniform(0), lowered = new THREE.DataTexture(new Uint8Array(steps), steps, 1, THREE.RedFormat, THREE.UnsignedByteType);
  lowered.minFilter = lowered.magFilter = THREE.LinearFilter;
  lowered.wrapS = THREE.RepeatWrapping;
  const lie = (skyline: Float32Array, seed: number, faces: number) => { const { turn, lower } = behindOf(skyline, seed, faces); turned.value = (turn / steps) * Math.PI * 2; (lowered.image as { data: Uint8Array }).data = lower; lowered.needsUpdate = true; };
  lie(skyline, seed, faces);

  // ---- The picture ---- Red and green: how a place falls (x and z of its normal). Blue: how far off. Alpha: how far under the line against the sky it lies.
  const target = new THREE.RenderTarget(WIDE, HIGH, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, samples: 0, generateMipmaps: true });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.magFilter = THREE.LinearFilter;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  target.texture.wrapS = THREE.RepeatWrapping;
  target.texture.anisotropy = 4;
  target.texture.name = "place-beyond";
  const laying = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
  laying.fragmentNode = Fn(() => {
    const at = uv().toConst(), round = at.x.mul(Math.PI * 2).toConst(), there = round.mul(-2).add(turned).toConst(), out = vec2(sin(there), cos(there).negate()).toConst(), up = mix(float(LOW), float(TOP), at.y).toConst();
    const low = texture(lowered, vec2(at.x, 0.5)).level(float(0)).r.max(0.05).toConst();
    // How high the land there stands to the eye.
    const stands = (r: Float) => { const p = near.inMap(out.mul(r) as unknown as Vec2).toVar(), edge = min(min(p.x, p.y), min(p.x.oneMinus(), p.y.oneMinus())); return texture(near.heights, clamp(p, 0, 1) as unknown as Vec2).level(float(0)).r.mul(smoothstep(0.004, 0.05, edge)).div(r.mul(2)).mul(low); };
    const COUNT = 140, step = (TO - FROM) / COUNT, hit = float(0).toVar(), line = float(-1).toVar(), crest = float(FROM).toVar();
    Loop(COUNT, ({ i }) => {
      const r = float(i).mul(step).add(FROM).toVar() as unknown as Float, v = stands(r).toVar();
      hit.assign(select(hit.equal(0).and(v.greaterThan(up)), r, hit));
      crest.assign(select(v.greaterThan(line), r, crest));
      line.assign(max(line, v));
    });
    // (What lies over the line is the crest under it, so that nothing foreign comes in where the picture is read between two dots.)
    const r = select(hit.equal(0), crest, hit).toVar(), a = max(r.sub(step), FROM).toVar(), b = r.toVar();
    Loop(5, () => { const m = a.add(b).mul(0.5).toVar(), over = stands(m as unknown as Float).greaterThan(up); b.assign(select(over, m, b)); a.assign(select(over, a, m)); });
    r.assign(select(hit.equal(0), r, b));
    const rock = texture(near.rock, near.inMap(out.mul(r) as unknown as Vec2)).level(float(0.6)).toVar(), slant = rock.xy.mul(2).sub(1), y = max(float(1).sub(dot(slant, slant)), 0.02).sqrt();
    // Turned over with the land. (A gully counts as less steep than it is: snow lies there.)
    const ahead = dot(slant, out), aside = dot(slant, vec2(out.y.negate(), out.x)), n = normalize(vec3(sin(round).mul(ahead).sub(cos(round).mul(aside)).mul(low), y, cos(round).negate().mul(ahead).sub(sin(round).mul(aside)).mul(low))).mul(mix(float(0.62), float(1.06), smoothstep(0.15, 0.6, rock.z)));
    return vec4(n.x.mul(0.5).add(0.5), n.z.mul(0.5).add(0.5), r.sub(FROM).div(TO - FROM), line.sub(up).mul(20).add(0.5).clamp(0, 1));
  })();
  const quad = new THREE.QuadMesh(laying), programs = pipelinesOf(o.renderer);
  let owed = true;

  // ---- The ring it is seen on ----
  const SIDES = 256, at: number[] = [], spots: number[] = [], index: number[] = [];
  for (let i = 0; i <= SIDES; i++) for (const up of [-0.15, TOP]) { const a = (i / SIDES) * Math.PI * 2; at.push(Math.sin(a) * OUT, up * OUT, -Math.cos(a) * OUT); spots.push(i / SIDES, (up - LOW) / (TOP - LOW)); }
  for (let i = 0; i < SIDES; i++) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  shape.setAttribute("spot", new THREE.Float32BufferAttribute(spots, 2));
  shape.setIndex(index);
  // (Its edge is drawn soft over the sky, but it is one of the solid things, in their order: before the water, which shows it again.)
  const mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, alphaTest: 0.01 });
  mat.positionNode = positionLocal.add(cameraPosition);
  const place = varying(attribute<"vec2">("spot", "vec2")) as unknown as Vec2, seen = texture(target.texture, place);
  mat.colorNode = Fn(() => {
    const read = seen.toVar(), flat = normalize(varying(positionLocal).mul(vec3(1, 0, 1))).toVar(), side = read.xy.mul(2).sub(1).toVar(), n = vec3(side.x, max(float(1).sub(dot(side, side)), 0.02).sqrt(), side.y).toVar();
    const away = read.z.mul(TO - FROM).add(FROM).sqrt().mul(AWAY).toVar(), up = max(mix(float(LOW), float(TOP), place.y), 0).toVar(), high = up.mul(away).toVar();
    const rag = texture(o.noise, vec2(place.x.mul(41), place.y.mul(1.3))).toVar(), steep = n.y.oneMinus().toVar(), shady = dot(n.xz, near.noon).negate();
    const snow = smoothstep(-90, 160, high.sub(760).add(shady.mul(260)).add(rag.g.sub(0.5).mul(420))).mul(smoothstep(0.4, 0.28, steep.add(rag.b.sub(0.5).mul(0.1)))).toVar();
    const wood = smoothstep(520, 300, high.add(rag.a.sub(0.5).mul(200)));
    const colour = mix(mix(mix(vec3(0.1, 0.102, 0.108), vec3(0.2, 0.196, 0.19), rag.r.mul(0.6).add(steep.mul(0.6)).clamp(0, 1)), vec3(0.04, 0.055, 0.032), wood), vec3(0.66, 0.69, 0.74), snow);
    const lit = colour.mul(o.sunTint.mul(max(dot(n, o.sun), 0)).add(o.shadeTint.mul(n.y.mul(0.35).add(0.62).add(dot(n.xz, o.sun.xz).mul(0.25)))));
    // (Its air by how far off it is, low over the ground, where the haze lies. No air of a valley is as thin as its height would have it.) And bluer than a
    // valley's haze: over so much of it the air itself has a colour.
    return vec4(o.air(lit as unknown as Vec3, cameraPosition.add(flat.mul(away.mul(mix(float(1.25), float(0.2), toSun(flat as unknown as Vec3, o.sun))))).add(vec3(0, up.mul(260).add(26), 0)) as unknown as Vec3).mul(mix(vec3(1), vec3(0.93, 1.02, 1.1), smoothstep(0.3, 0.75, o.sunTint.z.div(max(o.sunTint.x, 0.05))))), 1);
  })();
  mat.opacityNode = clamp(seen.a.sub(0.5).div(max(fwidth(seen.a), 1e-4)).add(0.5), 0, 1);
  const object = new THREE.Mesh(shape, mat);
  object.name = "place-beyond";
  // (After the sky, which writes no depth. Not before it is drawn.)
  object.renderOrder = 5;
  object.frustumCulled = false;
  object.visible = false;
  return {
    object,
    draw(rock) {
      if (!owed) return;
      const before = o.renderer.getRenderTarget(), show = () => quad.render(o.renderer);
      o.renderer.setRenderTarget(target);
      // (Its program is asked for from the start, whether the rock is there or not.)
      const waits = programs ? programs.async(show, quad) > 0 : (show(), false);
      o.renderer.setRenderTarget(before);
      owed = waits || !rock;
      object.visible ||= !owed;
    },
    // (The old ones stand until then.)
    become(skyline, seed = 1, faces = 0) { lie(skyline, seed, faces); owed = true; },
    dispose() { shape.dispose(); mat.dispose(); laying.dispose(); target.dispose(); lowered.dispose(); },
  };
}
