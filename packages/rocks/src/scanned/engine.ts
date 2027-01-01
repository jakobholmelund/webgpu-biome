// Scanned rocks and deadwood: every kind of thing in one buffer, every sheet in one texture array, culled and given its
// level of detail on the graphics card, drawn in one call each for the picture and for shadows. What makes a scan sit in
// a place is laid on here: moss, lichen, litter, wet, and the soil it is sunk in.

import * as THREE from "three/webgpu";
import {
  Discard, Fn, If, abs, atomicAdd, atomicLoad, atomicStore, attribute, bitXor, clamp, cross, dFdx, dFdy, dot, float, floor, fract, instanceIndex, int, length, max, min, mix,
  normalize, positionGeometry, positionWorld, pow, reflect, screenCoordinate, select, shiftRight, smoothstep, step, storage, texture, uint, uniform, uniformArray, varying, vec2, vec3, vec4,
} from "three/tsl";
import { cameraCullView } from "../engine.ts";
import { warnOfLostDraws } from "../lostDraws.ts";
import { cardOnly, freedOnceDrawn, letGoOfNodes } from "../release.ts";
import { COVER } from "./catalogue.ts";
import { type ScannedMesh, loadScannedMesh } from "./mesh.ts";
import { SCANNED_PICTURE_SIZE, type ScannedPictures, canDecode, loadScannedPictures } from "./pictures.ts";
import { SCANNED_STRIDE, type ScannedAsset, type ScannedSheet } from "./types.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

export const MAX_SCANNED_ASSETS = 24;
const LEVELS = 4;
const [MOSS, LICHEN, LITTER, GRAIN] = [0, 1, 2, 3];

/** What a host tells of its place, in TSL. Each is optional. */
export interface ScannedWorld {
  /** The ground's height: where a thing goes into the soil. */
  ground?(xz: Vec2): Float;
  /** The ground's own colour there (linear, unlit), which the collar round a thing's foot takes. `leaves` is what it is without this: oak litter. */
  soil?(xz: Vec2, leaves: Vec3): Vec3;
  /**
   * The ground as it is drawn there: its colour (linear, unlit), and in `a` how high its bits stand (0..1). With it a thing
   * goes into that ground at a ragged line one to three centimetres up, its bits against the stone and damp over them, and
   * has no collar: `soil` is not asked. Without it, the collar.
   */
  floor?(xz: Vec2): Vec4;
  /** How high what grows there stands (m), asked where `floor` is given: up to there a thing stands among blades, in their shade and a little earthy. Left out: nothing grows round it. */
  grown?(xz: Vec2): Float;
  /** How many leaves fall there, times `environment.litter`: 1 under trees, 0 in the open. */
  litter?(xz: Vec2): Float;
  /** How much of the sun comes past clouds and far shade. */
  sun?(xz: Vec2, y: Float): Float;
  /** How much of the sun reaches a place on a thing, its side turned as `normal` (the shadow map). */
  sun3d?(at: Vec3, normal: Vec3): Float;
  /** How much of the sky is seen (0 under a dense crown, 1 in the open). */
  sky?(xz: Vec2): Float;
  tint?(xz: Vec2): Vec3;
  air?(colour: Vec3, at: Vec3): Vec3;
}

export interface ScannedEnvironment {
  /** Toward the sun. */
  sun: THREE.Vector3;
  sunTint: THREE.Vector3;
  shadeTint: THREE.Vector3;
  /** 0 none, 1 as in a damp wood, 2 smothered. Times each thing's own `moss`. */
  moss: number;
  lichen: number;
  /** Fallen leaves and needles on what lies flat, and in the collar. */
  litter: number;
  /** 0 dry .. 1 streaming. */
  wetness: number;
  /** The water's height (m): what stands in it is wet to a hand over it. */
  waterLevel: number;
  /** How much of the shine of what is wet stays on what lies under the water, 0 (default: what shines is the water's own surface, over it) to 1 (as up to 0.4). */
  shineUnderWater: number;
}

export interface ScannedDetail {
  /** How far a level may lie from the full scan in the picture (dots) before a finer one is drawn. */
  tolerance: number;
  /** Things smaller than this in the picture (dots) are not drawn. */
  minScreenPx: number;
  frustumCull: boolean;
  /** How much coarser the shadow pass may be. */
  shadowTolerance: number;
}

export interface ScannedRocksOptions {
  /** Rows of `SCANNED_STRIDE` numbers (`packScannedRocks`). Their fourth is an index into `assets`. */
  instances: Float32Array;
  assets: readonly ScannedAsset[];
  world?: ScannedWorld;
  detail?: Partial<ScannedDetail>;
  /** Dots a side of each sheet (1024 as shipped; 512 takes a quarter of the memory). */
  pictureSize?: number;
  coverSize?: number;
}

export interface ScannedRocks {
  readonly object: THREE.Group;
  readonly environment: ScannedEnvironment;
  readonly detail: ScannedDetail;
  readonly count: number;
  /** Settles once the meshes and pictures are in and drawn from: `false` where they cannot be (Node, a failed fetch). */
  readonly ready: Promise<boolean>;
  setInstances(instances: Float32Array): void;
  /** Until it is called with `false`, the next `update` and render are for a shadow map: depth only, coarser. */
  setShadowPass(on: boolean): void;
  /** Once a frame, before rendering. `pictureHeight`: the height in pixels of the picture it is drawn into, where that is not the drawing buffer's (a host that draws a smaller picture and scales it up). */
  update(renderer: THREE.WebGPURenderer, camera: THREE.Camera, pictureHeight?: number): void;
  dispose(): void;
}

export const DEFAULT_SCANNED_DETAIL: ScannedDetail = { tolerance: 0.65, minScreenPx: 2.5, frustumCull: true, shadowTolerance: 3 };

/** Turn `v` by the quaternion `q`. */
const turn = (q: Vec4, v: Vec3): Vec3 => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2)) as unknown as Vec3;

/** Smooth noise in 0..1 by place. */
const hash = (p: Vec3): Float => {
  const q = fract(p.mul(0.1031)).toConst(), r = q.add(dot(q, vec3(q.z, q.y, q.x).add(31.32))).toConst();
  return fract(r.x.add(r.y).mul(r.z)) as unknown as Float;
};
const noise = Fn(([p]: [Vec3]) => {
  const i = floor(p).toConst(), f = fract(p).toConst(), u = f.mul(f).mul(f.mul(-2).add(3)).toConst();
  const c = (x: number, y: number, z: number) => hash(i.add(vec3(x, y, z)));
  return mix(mix(mix(c(0, 0, 0), c(1, 0, 0), u.x), mix(c(0, 1, 0), c(1, 1, 0), u.x), u.y), mix(mix(c(0, 0, 1), c(1, 0, 1), u.x), mix(c(0, 1, 1), c(1, 1, 1), u.x), u.y), u.z);
}) as unknown as (p: Vec3) => Float;

export function createScannedRocks(options: ScannedRocksOptions): ScannedRocks {
  const { assets, world = {} } = options;
  if (assets.length > MAX_SCANNED_ASSETS) throw new Error(`webgpu-rocks: at most ${MAX_SCANNED_ASSETS} scanned things at once, got ${assets.length}`);
  const group = new THREE.Group();
  group.name = "webgpu-rocks-scanned";
  const environment: ScannedEnvironment = {
    sun: new THREE.Vector3(0.4, 0.7, 0.4).normalize(), sunTint: new THREE.Vector3(1.14, 1.04, 0.86), shadeTint: new THREE.Vector3(0.47, 0.54, 0.64),
    moss: 1, lichen: 0.6, litter: 0.6, wetness: 0, waterLevel: -999, shineUnderWater: 0,
  };
  const detail: ScannedDetail = { ...DEFAULT_SCANNED_DETAIL, ...options.detail };

  const sheets: ScannedSheet[] = [];
  for (const a of assets) if (!sheets.includes(a.sheet)) sheets.push(a.sheet);
  const fill = (f: (a: ScannedAsset) => THREE.Vector4) => uniformArray(Array.from({ length: MAX_SCANNED_ASSETS }, (_, i) => (assets[i] ? f(assets[i]) : new THREE.Vector4())), "vec4");
  // (half the side its corners are counted in, its radius, its top, its sheet)
  const uShape = fill((a) => new THREE.Vector4(a.size, a.bounds.radius, a.bounds.top, sheets.indexOf(a.sheet)));
  // Thin/compound clusters (e.g. cobbles, low slabs) lose silhouette area faster than a boulder with the same raw Hausdorff error.
  const uOff = fill((a) => new THREE.Vector4(...Array.from({ length: LEVELS }, (_, l) => {
    const raw = (a.levels[l] ?? { off: 1e9 }).off;
    const rel = raw / Math.max(0.05, a.bounds.top);
    const guard = l === 0 ? 1 : Math.min(4.0, Math.max(1, rel * 16));
    return raw * guard;
  })));
  // (is it wood, how much of the laid-on grain it takes, how glassy it is)
  const uStuff = fill((a) => new THREE.Vector4(a.stuff === "wood" ? 1 : 0, a.grain ?? 1, a.shine ?? 0, 0));

  const uEye = uniform(new THREE.Vector3()), uAhead = uniform(new THREE.Vector3(0, 0, -1)), uRight = uniform(new THREE.Vector3(1, 0, 0)), uUp = uniform(new THREE.Vector3(0, 1, 0));
  /** (tan of half the width, of half the height, dots a metre covers at one metre, 1 to cull by the view) */
  const uView = uniform(new THREE.Vector4(1, 1, 900, 1));
  /** (dots a level may be off, smallest drawn, how many things, 1 during shadow pass) */
  const uDetail = uniform(new THREE.Vector4(1, 2, 0, 0));
  const uSun = uniform(environment.sun.clone()), uSunTint = uniform(environment.sunTint.clone()), uShade = uniform(environment.shadeTint.clone());
  /** (moss, lichen, litter, wetness) and the water's height */
  const uEnv = uniform(new THREE.Vector4()), uWater = uniform(-999), uDrowned = uniform(0);

  // First `D` indirect draws are opaque solid rocks (Early-Z / HSR intact); next `D` are only rocks actively crossfading.
  const D = assets.length * LEVELS;
  const TOTAL_D = D * 2;
  const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(Math.max(1, TOTAL_D) * 5), 5);
  const argStore = storage(args, "uint", Math.max(1, TOTAL_D) * 5).toAtomic();
  const reset = Fn(() => { atomicStore(argStore.element(instanceIndex.mul(uint(5)).add(uint(1))), uint(0)); })().compute(Math.max(1, TOTAL_D)).setName("scanned-reset");

  const toCard = cardOnly();
  let count = 0, capacity = 0, disposed = false, shadow = false, pictures: ScannedPictures | null = null;
  let rows!: THREE.StorageBufferAttribute, shown!: THREE.StorageBufferAttribute, cull!: THREE.ComputeNode;
  let geometry: THREE.BufferGeometry | null = null, fadeGeometry: THREE.BufferGeometry | null = null;
  let mesh: THREE.Mesh | null = null, fadeMesh: THREE.Mesh | null = null, caster: THREE.Mesh | null = null;

  const makeBuffers = (n: number) => {
    capacity = Math.max(1, n);
    rows = new THREE.StorageBufferAttribute(new Float32Array(capacity * SCANNED_STRIDE), 4);
    shown = toCard.add(new THREE.StorageBufferAttribute(capacity * 3 * LEVELS * 2, 4));
    const from = storage(rows, "vec4", capacity * 3).toReadOnly(), to = storage(shown, "vec4", capacity * 3 * LEVELS * 2);
    cull = Fn(() => {
      const i = instanceIndex.mul(uint(3));
      If(float(instanceIndex).lessThan(uDetail.z), () => {
        const a = from.element(i).toConst(), q = from.element(i.add(uint(1))).toConst(), b = from.element(i.add(uint(2))).toConst();
        const which = int(a.w.add(0.5)).toConst(), shape = (uShape.element(which) as unknown as Vec4).toConst(), off = (uOff.element(which) as unknown as Vec4).mul(b.x).toConst();
        const r = max(shape.y, shape.z).mul(b.x).mul(1.08).toConst();
        const way = vec3(a.x, a.y, a.z).add(vec3(0, shape.z.mul(b.x).mul(0.4), 0)).sub(uEye).toConst(), away = length(way).toConst(), ahead = dot(way, uAhead).toConst();
        const across = max(ahead, 0.3), inView = ahead.greaterThan(r.negate()).and(abs(dot(way, uRight)).lessThan(across.mul(uView.x).add(r.mul(uView.x.add(1))))).and(abs(dot(way, uUp)).lessThan(across.mul(uView.y).add(r.mul(uView.y.add(1)))));
        const big = r.mul(2).mul(uView.z).div(max(away, 0.25)).toConst();
        If(big.greaterThan(uDetail.y).and(inView.or(uView.w.lessThan(0.5))), () => {
          // (The coarsest level whose distance from the scan is still under so many dots, seen from the thing's near side,
          // with a smooth stipple handoff across [0.75, 1.15] * tolerance only on the small crossfading subset so solid rocks keep Early-Z.)
          const perM = uView.z.div(max(away.sub(r), 0.15)), px = off.mul(perM).toConst();
          const emitSolid = (lv: THREE.Node<"uint">) => {
            const draw = uint(which).mul(uint(LEVELS)).add(lv).toConst();
            const slot = atomicLoad(argStore.element(draw.mul(uint(5)).add(uint(4)))).add(atomicAdd(argStore.element(draw.mul(uint(5)).add(uint(1))), uint(1))).mul(uint(3)).toConst();
            to.element(slot).assign(vec4(a.x, a.y, a.z, a.w.add(float(lv).mul(32))));
            to.element(slot.add(uint(1))).assign(q);
            to.element(slot.add(uint(2))).assign(b);
          };
          const emitFade = (lv: number) => {
            const draw = uint(D).add(uint(which).mul(uint(LEVELS)).add(uint(lv))).toConst();
            const slot = atomicLoad(argStore.element(draw.mul(uint(5)).add(uint(4)))).add(atomicAdd(argStore.element(draw.mul(uint(5)).add(uint(1))), uint(1))).mul(uint(3)).toConst();
            to.element(slot).assign(vec4(a.x, a.y, a.z, a.w.add(lv * 32)));
            to.element(slot.add(uint(1))).assign(q);
            to.element(slot.add(uint(2))).assign(b);
          };
          const hi = uDetail.x.mul(1.15), lo = uDetail.x.mul(0.75);
          const inBand = uDetail.w.lessThan(0.5).and(
            px.y.greaterThan(lo).and(px.y.lessThan(hi))
              .or(px.z.greaterThan(lo).and(px.z.lessThan(hi)))
              .or(px.w.greaterThan(lo).and(px.w.lessThan(hi))),
          );
          If(inBand, () => {
            If(px.y.greaterThan(lo), () => emitFade(0));
            If(px.y.lessThan(hi).and(px.z.greaterThan(lo)), () => emitFade(1));
            If(px.z.lessThan(hi).and(px.w.greaterThan(lo)), () => emitFade(2));
            If(px.w.lessThan(hi), () => emitFade(3));
          }).Else(() => {
            const level = select(px.w.lessThan(uDetail.x), uint(3), select(px.z.lessThan(uDetail.x), uint(2), select(px.y.lessThan(uDetail.x), uint(1), uint(0))));
            emitSolid(level);
          });
        });
      });
    })().compute(1).setName("scanned-cull");
  };

  const load = (instances: Float32Array) => {
    if (instances.length % SCANNED_STRIDE) throw new Error(`webgpu-rocks: scanned instances come in rows of ${SCANNED_STRIDE}, got ${instances.length} numbers`);
    const n = instances.length / SCANNED_STRIDE, of = new Uint32Array(Math.max(1, assets.length));
    for (let i = 0; i < n; i++) {
      const which = instances[i * SCANNED_STRIDE + 3];
      if (!assets[which]) throw new Error(`webgpu-rocks: row ${i} is of thing ${which}, and there are ${assets.length}`);
      of[which]++;
    }
    if (n > capacity || !capacity) {
      if (capacity) { dropMeshes(); cull.dispose(); rows.dispose(); shown.dispose(); }
      makeBuffers(n);
      if (geometry && fadeGeometry && pictures) makeMeshes(geometry, fadeGeometry, pictures);
    }
    count = n;
    (rows.array as Float32Array).set(instances);
    rows.needsUpdate = true;
    const u = args.array as Uint32Array;
    let first = 0;
    for (let a = 0; a < assets.length; a++) for (let l = 0; l < LEVELS; l++) { u[(a * LEVELS + l) * 5 + 4] = first; first += of[a]; }
    for (let a = 0; a < assets.length; a++) for (let l = 0; l < LEVELS; l++) { u[(D + a * LEVELS + l) * 5 + 4] = first; first += of[a]; }
    args.needsUpdate = true;
    cull.count = Math.max(1, n);
  };

  /** What a corner's place comes to, and all that goes along with the thing it is of. */
  const stand = () => {
    const from = storage(shown, "vec4", capacity * 3 * LEVELS * 2).toReadOnly(), i = instanceIndex.mul(uint(3));
    const a = from.element(i).toConst(), q = from.element(i.add(uint(1))).toConst(), b = from.element(i.add(uint(2))).toConst();
    const levelF = floor(a.w.div(32).add(1e-4)).toConst();
    const which = int(a.w.sub(levelF.mul(32)).add(0.5)).toConst(), shape = (uShape.element(which) as unknown as Vec4).toConst();
    const corner = positionGeometry as unknown as Vec3, light = (attribute("place", "vec4") as unknown as Vec4).w;
    // Keep unshrunk `b.x` from `cull` so LOD crossfade `pxInst` matches `cull` bit-for-bit even while shrinking out at `minScreenPx`.
    const rInst = max(shape.y, shape.z).mul(b.x).mul(1.08).toConst();
    const awayInst = length(vec3(a.x, a.y, a.z).add(vec3(0, shape.z.mul(b.x).mul(0.4), 0)).sub(uEye)).toConst();
    const bigInst = rInst.mul(2).mul(uView.z).div(max(awayInst, 0.25)).toConst();
    const smallInst = smoothstep(uDetail.y, uDetail.y.mul(1.6), bigInst);
    const scaleEff = b.x.mul(smallInst.mul(0.6).add(0.4)).toConst();
    // (No two alike: each is drawn out a little along its own axes.)
    const long = vec3(fract(b.y.mul(7.13)), fract(b.y.mul(13.37)), fract(b.y.mul(23.91))).mul(0.16).add(0.92).toConst();
    const own = corner.mul(shape.x).mul(scaleEff).mul(long).toConst(), faces = normalize((attribute("faces", "vec4") as unknown as Vec4).xyz.div(long)).toConst();
    const up = turn(q as unknown as Vec4, faces as unknown as Vec3).toConst();
    return { a, q, b, scaleEff, rInst, awayInst, which, levelF, shape, own, faces, up, light, long, place: vec3(a.x, a.y, a.z).add(turn(q as unknown as Vec4, own as unknown as Vec3)) };
  };

  /** How ready a place is for moss, over 0 where it grows: flat, hollow and near the damp ground first, in patches. */
  const mossAt = (own: Vec3, up: Float, open: Float, seed: Float, wanted: Float, wood: Float): Float => {
    const p = own.add(vec3(seed.mul(37.1), seed.mul(11.7), seed.mul(23.3)));
    const patch = noise(p.mul(1.55) as unknown as Vec3).mul(0.62).add(noise(p.mul(4.7) as unknown as Vec3).mul(0.38)).sub(0.5);
    // (Where the host wants none there is none, not even in the deepest hollow.)
    return up.mul(0.72).add(float(1).sub(open).mul(0.45)).add(patch.mul(1.5)).add(wanted.mul(0.95)).sub(float(1.47)).add(wood.mul(0.12)).sub(float(1).sub(smoothstep(0, 0.05, uEnv.x)).mul(0.8)) as unknown as Float;
  };

  function makeMeshes(geo: THREE.BufferGeometry, fadeGeo: THREE.BufferGeometry, pic: ScannedPictures) {
    const solidLod: number[] = Array.from({ length: D }, (_, d) => d * 20);
    const fadeLod: number[] = Array.from({ length: D }, (_, d) => (D + d) * 20);
    geo.setIndirect(args, solidLod);
    fadeGeo.setIndirect(args, fadeLod);
    const makeSkin = (withFade: boolean) => {
      const skin = new THREE.MeshBasicNodeMaterial({ fog: false });
      skin.name = withFade ? "scanned-rocks-fade" : "scanned-rocks";
      const s = stand();
      const wantedOf = (moss: Float) => clamp(uEnv.x.mul(moss), 0, 2);
      const wood = (uStuff.element(s.which) as unknown as Vec4).x;
      // (Moss stands a finger off the stone, in the outline too.)
      const swell = smoothstep(0, 0.4, mossAt(s.own as unknown as Vec3, s.up.y as unknown as Float, s.light as unknown as Float, s.b.y as unknown as Float, wantedOf(s.b.z as unknown as Float), wood)).mul(0.016).mul(smoothstep(0.1, 0.5, s.shape.y.mul(s.scaleEff)));
      skin.positionNode = s.place.add(s.up.mul(swell));
      const vUp = varying(vec4(s.up, s.b.y), "vScanUp") as unknown as Vec4, vOwn = varying(vec4(s.own, s.b.z), "vScanOwn") as unknown as Vec4, vTurn = varying(s.q, "vScanTurn") as unknown as Vec4;
      const vFaces = varying(vec4(s.faces, s.b.w), "vScanFaces") as unknown as Vec4;
      const vMap = varying(vec4(attribute("map", "vec2") as unknown as Vec2, s.shape.w, wood), "vScanMap") as unknown as Vec4;
      const vLong = varying(vec4(s.long, s.shape.z.mul(s.scaleEff)), "vScanLong") as unknown as Vec4;
      const vSkin = varying((uStuff.element(s.which) as unknown as Vec4).yz, "vScanSkin") as unknown as Vec2;
      const vLod = withFade ? (() => {
        const pxInst = (uOff.element(s.which) as unknown as Vec4).mul(s.b.x).mul(uView.z.div(max(s.awayInst.sub(s.rInst), 0.15)));
        const hiTol = uDetail.x.mul(1.15), loTol = uDetail.x.mul(0.75);
        const to1 = float(1).sub(smoothstep(loTol, hiTol, pxInst.y));
        const to2 = float(1).sub(smoothstep(loTol, hiTol, pxInst.z));
        const to3 = float(1).sub(smoothstep(loTol, hiTol, pxInst.w));
        const lodFrom = select(s.levelF.lessThan(0.5), to1, select(s.levelF.lessThan(1.5), to2, select(s.levelF.lessThan(2.5), to3, float(0))));
        const lodUntil = select(s.levelF.lessThan(0.5), float(1), select(s.levelF.lessThan(1.5), to1, select(s.levelF.lessThan(2.5), to2, to3)));
        return varying(vec2(lodFrom, lodUntil), "vScanLod") as unknown as Vec2;
      })() : null;

      skin.colorNode = Fn(() => {
        if (vLod) {
          const sx = uint(screenCoordinate.x), sy = uint(screenCoordinate.y);
          const h0 = bitXor(sx.mul(uint(0x27d4eb2d)), sy.mul(uint(0x165667b1)));
          const h1 = bitXor(h0, shiftRight(h0, uint(15))).mul(uint(0x2c1b3c6d));
          const h2 = bitXor(h1, shiftRight(h1, uint(12)));
          const dither = float(h2.bitAnd(uint(0xffff))).div(65536);
          Discard(dither.lessThan(vLod.x).or(dither.greaterThanEqual(vLod.y)));
        }
      const at = positionWorld.toConst(), xz = vec2(at.x, at.z).toConst(), eye = uEye.sub(at).toConst(), away = length(eye).toConst(), view = eye.div(away).toConst();
      const q = normalize(vTurn).toConst(), seed = vUp.w.toConst(), own = vOwn.xyz.toConst(), isWood = vMap.w.toConst(), layer = int(vMap.z.add(0.5)).toConst();
      const sheet = texture(pic.colour, vMap.xy).depth(layer).toConst() as unknown as Vec4, shape = texture(pic.normal, vMap.xy).depth(layer).toConst() as unknown as Vec4;
      const open = sheet.a.toConst(), wore = shape.a.toConst(), gritty = vSkin.x.toConst(), shine = vSkin.y.toConst();
      const nOwn = normalize(shape.xyz.mul(2).sub(1).div(vLong.xyz)).toVar(), nWide = normalize(vUp.xyz).toConst();

      // Two layings of a tile, from the two ways the stone faces most (after Inigo Quilez's biplanar mapping), out of thirteen: a
      // cube's sides, edges and corners. (Of its three sides alone, what faces between them wears it drawn out to 1.7 times, and
      // looks combed; so it is 1.13 at most.)
      const facing = normalize(vFaces.xyz).toConst(), side = abs(facing).toConst(), px = dFdx(own).toConst(), py = dFdy(own).toConst();
      const hand = step(vec3(0), facing).mul(2).sub(1).toConst() as unknown as Vec3;
      const mx = side.x.greaterThan(side.y).and(side.x.greaterThan(side.z)).toConst(), my = mx.not().and(side.y.greaterThan(side.z)).toConst();
      const lx = side.x.lessThanEqual(side.y).and(side.x.lessThanEqual(side.z)).toConst(), ly = lx.not().and(side.y.lessThanEqual(side.z)).toConst();
      const most = max(side.x, max(side.y, side.z)).toConst(), least = min(side.x, min(side.y, side.z)).toConst(), mid = side.x.add(side.y).add(side.z).sub(most).sub(least).toConst();
      const toMost = select(mx, vec3(1, 0, 0), select(my, vec3(0, 1, 0), vec3(0, 0, 1))).toConst() as unknown as Vec3, toLeast = select(lx, vec3(1, 0, 0), select(ly, vec3(0, 1, 0), vec3(0, 0, 1))).toConst() as unknown as Vec3;
      // (How squarely it faces each: the nearest side, edge and corner, and the next best of the ten others.)
      const EDGE = Math.SQRT1_2, CORNER = 1 / Math.sqrt(3), s1 = most, s2 = most.add(mid).mul(EDGE).toConst(), s3 = most.add(mid).add(least).mul(CORNER).toConst();
      const third = max(min(s1, min(s2, s3)), max(most.add(least).mul(EDGE), max(most.add(mid).sub(least).mul(CORNER), mid))).toConst();
      const is1 = s1.greaterThanEqual(s2).and(s1.greaterThanEqual(s3)).toConst(), is2 = is1.not().and(s2.greaterThanEqual(s3)).toConst();
      const ways = [toMost.mul(hand), float(1).sub(toLeast).mul(hand).mul(EDGE), hand.mul(CORNER)].map((v) => (v as unknown as Vec3).toConst());
      const way1 = select(is1, ways[0], select(is2, ways[1], ways[2])).toConst() as unknown as Vec3;
      const way2 = select(is1, select(s2.greaterThanEqual(s3), ways[1], ways[2]), select(is2, select(s1.greaterThanEqual(s3), ways[0], ways[2]), select(s1.greaterThanEqual(s2), ways[0], ways[1]))).toConst() as unknown as Vec3;
      const squarely1 = max(s1, max(s2, s3)), squarely2 = s1.add(s2).add(s3).sub(squarely1).sub(min(s1, min(s2, s3)));
      const over1 = squarely1.sub(third).max(0).toConst(), over2 = squarely2.sub(third).max(0).toConst(), w1 = over1.mul(over1).add(1e-7), w2 = over2.mul(over2);
      const first = w1.div(w1.add(w2)).toConst();
      /** The tile's own two ways on what faces `v`: across, and up it. */
      const axes = (v: Vec3): [Vec3, Vec3] => {
        const across = select(abs(v.y).greaterThan(0.9), vec3(1, 0, 0), vec3(v.z, 0, v.x.negate()).div(max(length(vec2(v.x, v.z)), 1e-4))).toConst() as unknown as Vec3;
        return [across, cross(v, across).toConst() as unknown as Vec3];
      };
      const frame1 = axes(way1), frame2 = axes(way2), flat = ([u, v]: [Vec3, Vec3], p: Vec3): Vec2 => vec2(dot(p, u), dot(p, v)) as unknown as Vec2, back = ([u, v]: [Vec3, Vec3], s: Vec2): Vec3 => u.mul(s.x).add(v.mul(s.y)) as unknown as Vec3;
      const slow = noise(own.mul(1.9).add(seed.mul(61)) as unknown as Vec3).toConst(), spread = slow.mul(0.65).add(noise(own.mul(6.1).add(seed.mul(17)) as unknown as Vec3).mul(0.35)).toConst();
      // (Where one side is all there is, the second laying is of the same side, turned a quarter and closer, in patches:
      // no second look at the card, and no tile seen to come again.)
      const alone = smoothstep(0.965, 0.995, first).toConst(), other = float(1).sub(alone.mul(smoothstep(0.42, 0.56, spread))).toConst(), same = alone.greaterThan(0).toConst();
      const quarter = (v: Vec2): Vec2 => vec2(v.y.negate(), v.x).mul(1.27) as unknown as Vec2, picks = (v: Vec3): Vec2 => select(same, quarter(flat(frame1, v)), flat(frame2, v)) as unknown as Vec2;
      const lay = (tile: number, metres: number | Float, shift: number, twice = false) => {
        // (Pulled about a little by a slow noise, in metres: a tenth of its own size at most, or the tile is combed out into streaks.)
        const k = float(1).div(metres), off = vec2(seed.mul(5.3 + shift).add(slow.mul(0.05).mul(k)), seed.mul(3.1 + shift).add(shift).sub(slow.mul(0.04).mul(k))), way = (v: Vec3) => (twice ? picks(v) : flat(frame2, v)).mul(k);
        const one = texture(pic.cover, flat(frame1, own as unknown as Vec3).mul(k).add(off)).grad(flat(frame1, px as unknown as Vec3).mul(k), flat(frame1, py as unknown as Vec3).mul(k)).depth(int(tile)) as unknown as Vec4;
        const two = texture(pic.cover, way(own as unknown as Vec3).add(off)).grad(way(px as unknown as Vec3), way(py as unknown as Vec3)).depth(int(tile)) as unknown as Vec4;
        const a = one.toConst(), b = two.toConst(), share = twice ? select(same, other, first).toConst() : first;
        return { a, b, twice, share, all: mix(b, a, share).toConst() as unknown as Vec4 };
      };
      /** A tile's relief as a push on the normal, in the thing's own axes. (The tile's rows run down, its slopes up.) */
      const push = (t: ReturnType<typeof lay>): Vec3 => {
        const of = (v: Vec4) => vec2(v.z.mul(2).sub(1), v.w.mul(-2).add(1)) as unknown as Vec2, b = of(t.b), aside = back(frame2, b);
        return mix(t.twice ? select(same, back(frame1, vec2(b.y, b.x.negate()) as unknown as Vec2), aside) : aside, back(frame1, of(t.a)), t.share) as unknown as Vec3;
      };

      const albedo = pow(max(sheet.rgb, vec3(0.002)), vec3(2.2)).toVar();
      // (Baked for the shade of a wood: stone in the open is lighter, and browner under a blue sky.)
      albedo.mulAssign(mix(vec3(1.17, 1.09, 0.96), vec3(1.0, 0.98, 0.95), isWood));
      // Each its own tone: lighter or darker, warmer or greyer.
      const warm = fract(seed.mul(41.3)).sub(0.5);
      albedo.mulAssign(vec3(warm.mul(0.12).add(1), 1, warm.mul(-0.16).add(1)).mul(fract(seed.mul(17.9)).mul(0.36).add(0.82)));

      // Grain close by: what a scan of 2 to 4 mm a dot has not got.
      const near = float(1).sub(smoothstep(9, 26, away)).toConst();
      // (Twice: a sheet's dot is 5 mm on a boulder and the tile's crystals under one, and from a step away the gap between shows.)
      const close = float(1).sub(smoothstep(2.5, 7, away)).mul(float(1).sub(isWood)).toConst();
      // Linear zero-mean grain modulation around exact texture mean (0.62286) so mipmapping/biplanar blending never introduces Jensen darkening near the eye.
      const grain = lay(GRAIN, 0.34, 0), coarse = lay(GRAIN, 1.21, 3);
      const ratio = max(float(0.25), float(1).add(grain.all.x.sub(0.62286).mul(2.55)));
      const broad = max(float(0.25), float(1).add(coarse.all.x.sub(0.62286).mul(2.55)));
      albedo.mulAssign(mix(float(1), ratio, near.mul(mix(float(0.75).add(close.mul(0.2)), float(0.4), isWood)).mul(gritty)).mul(mix(float(1), broad, close.mul(0.7).mul(gritty))));
      nOwn.addAssign(push(grain).mul(near).mul(mix(float(0.42).add(close.mul(0.2)), float(0.26), isWood)).add(push(coarse).mul(close.mul(0.6))).mul(gritty));

      const n = normalize(turn(q as unknown as Vec4, nOwn as unknown as Vec3)).toVar();
      const bare = n.toConst();
      const over = world.ground ? at.y.sub(world.ground(xz)).toConst() : float(1);

      // Lichen, on what is dry, open and never quite upright under moss.
      const crust = lay(LICHEN, 0.62, 1).all;
      const wantL = clamp(uEnv.y, 0, 1.5), dry = smoothstep(-0.35, 0.35, nWide.y).mul(smoothstep(0.35, 0.8, open)).mul(smoothstep(0.05, 0.4, over));
      const lichen = smoothstep(0.35, 0.65, crust.a.mul(smoothstep(float(0.72).sub(wantL.mul(0.3)), float(0.84).sub(wantL.mul(0.3)), spread))).mul(dry).mul(clamp(wantL.mul(3), 0, 1)).mul(mix(float(0.92), float(0.55), isWood)).mul(float(1).sub(smoothstep(0.5, 0.85, shine))).toConst();
      albedo.assign(mix(albedo, pow(max(crust.rgb, vec3(0.002)), vec3(2.2)).mul(0.62), lichen));

      // Moss: the scan's own patches first, then wherever it would come next. Its edge follows its own tufts.
      // (Cushions on a twig are smaller than on a boulder.)
      const pad = lay(MOSS, clamp(vLong.w.mul(0.7), 0.17, 0.46) as unknown as Float, 2, true), tuft = pad.all.x.toConst();
      const ready = mossAt(own as unknown as Vec3, mix(nWide.y, bare.y, 0.35) as unknown as Float, open as unknown as Float, seed as unknown as Float, clamp(uEnv.x.mul(vOwn.w), 0, 2) as unknown as Float, isWood as unknown as Float)
        .add(wore.mul(smoothstep(0, 0.25, uEnv.x)).mul(0.9)).add(smoothstep(0.45, 0.05, over).mul(0.16)).toConst();
      const thick = ready.add(tuft.sub(0.5).mul(0.3)).toConst(), moss = smoothstep(0, mix(float(0.07), float(0.14), close), thick).toConst();
      const M = COVER.moss, colourOf = vec3(...M.base).add(vec3(...M.first).mul(pad.all.x)).add(vec3(...M.second).mul(pad.all.y));
      const deep = smoothstep(0.02, 0.5, ready).toConst();
      const green = pow(max(colourOf, vec3(0.004)), vec3(2.2)).mul(mix(vec3(1.02, 1.24, 0.78), vec3(0.68, 1.12, 0.74), smoothstep(0.3, 0.68, spread))).mul(mix(float(0.86), float(1.2), deep)).toVar();
      green.assign(mix(vec3(dot(green, vec3(0.2126, 0.7152, 0.0722))), green, 0.88));
      const nMoss = normalize(turn(q as unknown as Vec4, normalize(vFaces.xyz.add(nOwn.mul(0.35))).add(push(pad).mul(mix(float(0.4), float(1), near))) as unknown as Vec3)).toConst();
      // (Its rim rounds over: the slope of how thick it is, as the picture has it.)
      const rise = smoothstep(-0.02, 0.22, thick).mul(0.022).toConst(), ax = dFdx(at).toConst(), ay = dFdy(at).toConst();
      const r1 = cross(ay, nWide), r2 = cross(nWide, ax), det = dot(ax, r1).toConst();
      const rim = r1.mul(dFdx(rise)).add(r2.mul(dFdy(rise))).mul(select(det.lessThan(0), float(-1), float(1))).div(max(abs(det), 1e-9)).toConst();
      const rounded = rim.mul(min(1, float(1.2).div(max(length(rim), 0.001)))).mul(near);
      n.assign(normalize(mix(n, nMoss, moss).sub(rounded)));
      // (Bare stone at a cushion's foot lies in its shade.)
      const foot = smoothstep(-0.16, 0, thick).mul(float(1).sub(moss)).toConst();
      albedo.assign(mix(albedo.mul(float(1).sub(foot.mul(0.45))), green, moss));

      // Litter: caught on what lies flat, and heaped where the thing goes into the ground.
      // (Laid as the ground is, and up a wall as if the ground ran on up it: seen from above alone it would run down in streaks.)
      const wall = vec2(nWide.x, nWide.z).toConst(), run = xz.sub(wall.mul(over.max(0))).toConst();
      const fallen = texture(pic.cover, run.mul(0.93)).depth(int(LITTER)).toConst() as unknown as Vec4;
      const leaf = pow(max(fallen.rgb, vec3(0.004)), vec3(2.2)).mul(0.9).toConst();
      const flatly = smoothstep(0.72, 0.96, nWide.y).mul(smoothstep(0.5, 0.95, float(1).sub(open).mul(0.9).add(noise(own.mul(3.3).add(seed.mul(29)) as unknown as Vec3).mul(0.9))));
      const caught = smoothstep(0.62, 0.72, flatly.mul(world.litter ? uEnv.z.mul(world.litter(xz)) : uEnv.z).mul(0.75).add(fallen.a.mul(0.55)).sub(0.05)).mul(smoothstep(0, 0.1, flatly)).toConst();
      albedo.assign(mix(albedo, leaf, caught));
      n.assign(normalize(mix(n, vec3(0, 1, 0), caught.mul(0.6))));
      const shaded = float(1).toVar(), bed = float(0).toVar(), among = float(0).toVar();
      if (world.ground) {
        const ragged = noise(vec3(at.x, seed, at.z).mul(5.1) as unknown as Vec3).mul(0.6).add(noise(vec3(at.x, seed, at.z).mul(15) as unknown as Vec3).mul(0.4));
        if (world.floor) {
          // What lies against the stone is the ground's own: a needle or a pebble that stands higher reaches farther up it.
          const there = world.floor(run as unknown as Vec2).toConst(), tall = clamp(vLong.w.mul(0.05), 0.002, 0.022).mul(vFaces.w).toConst();
          const edge = tall.mul(ragged.mul(1.3).add(there.a.mul(1.2)).sub(0.45).add(clamp(nWide.y, 0, 1).mul(0.4))).toConst();
          bed.assign(smoothstep(edge.add(0.002), edge.sub(0.003), over));
          // (Damp drawn up out of the ground, higher here than there: a hand's breadth on a boulder.)
          albedo.mulAssign(float(1).sub(smoothstep(tall.mul(ragged.mul(5).add(1)).add(0.004), 0, over).mul(0.4).mul(float(1).sub(moss.mul(0.7)))));
          albedo.assign(mix(albedo, there.rgb.mul(there.a.mul(0.35).add(0.45)), bed));
          n.assign(normalize(mix(n, vec3(0, 1, 0), bed.mul(0.4))));
          shaded.assign(mix(float(0.55), float(1), smoothstep(-0.004, tall.mul(2.2).add(0.008), over)));
          if (world.grown) {
            const grown = world.grown.bind(world);
            If(over.lessThan(0.8), () => {
              const high = grown(run as unknown as Vec2).mul(ragged.mul(0.7).add(0.75)).toConst();
              among.assign(smoothstep(high.max(0.01), high.mul(0.12), over).mul(smoothstep(0.03, 0.12, high)));
            });
            albedo.mulAssign(mix(vec3(1), vec3(0.74, 0.76, 0.56), among.mul(float(1).sub(moss.mul(0.6)))));
            shaded.mulAssign(float(1).sub(among.mul(0.68)));
          }
        } else {
          const tall = clamp(vLong.w.mul(0.13), 0.001, 0.085).mul(vFaces.w).toConst();
          const edge = tall.mul(ragged.mul(1.5).add(fallen.a.mul(0.5)).add(clamp(nWide.y, 0, 1).mul(0.5))).toConst();
          bed.assign(smoothstep(edge, edge.mul(0.62).sub(0.004), over));
          const earth = world.soil ? world.soil(run as unknown as Vec2, leaf as unknown as Vec3) : leaf;
          // (Damp soil splashed and wicked up the stone over the litter.)
          albedo.mulAssign(float(1).sub(smoothstep(tall.mul(3.2), 0, over).mul(0.42).mul(float(1).sub(moss.mul(0.7)))));
          albedo.assign(mix(albedo, earth, bed));
          n.assign(normalize(mix(n, vec3(0, 1, 0), bed.mul(0.8))));
          shaded.assign(mix(float(0.42), float(1), smoothstep(-0.01, tall.mul(3).add(0.02), over)));
        }
      }

      // Wet: dark and tight-shining to a ragged hand's breadth over the water, and by `wetness` where rain lies.
      const line = uWater.add(0.075).add(noise(vec3(at.x, 0, at.z).mul(4) as unknown as Vec3).mul(0.09)).toConst();
      const soaked = max(smoothstep(line, line.sub(0.05), at.y).mul(step(-900, uWater)), clamp(uEnv.w, 0, 1).mul(smoothstep(-0.4, 0.5, n.y).mul(0.6).add(0.4))).toConst();
      const film = soaked.mul(float(1).sub(moss.mul(0.6))).toConst();
      albedo.assign(mix(albedo, pow(albedo, vec3(1.22)).mul(0.62), film));
      const rough = mix(mix(mix(mix(float(0.78), float(0.9), isWood), float(0.3), shine), float(0.95), max(moss, max(lichen, bed))), float(0.2), film).toConst();
      n.assign(normalize(mix(n, normalize(mix(nWide, n, 0.55)), film)));

      const ndl = dot(n, uSun).toConst(), ndv = clamp(dot(n, view), 0.02, 1).toConst();
      // Preserve mean moss tuft occlusion (0.6528) when close-up tuft detail fades out with distance so stones do not brighten past 20 m.
      const tuftHollow = mix(float(0.6528), tuft.mul(0.75).add(0.4), near);
      const hollow = mix(open, float(1), moss.mul(0.35)).mul(mix(float(1), tuftHollow, moss)).toConst();
      // (What lies deep sees less of the sun as well: a crack is dark though the shadow map is too coarse for it.)
      const deepShade = clamp(max(ndl, 0).add(hollow.mul(hollow).mul(2)).sub(0.75), 0, 1);
      const past = (world.sun ? world.sun(xz, at.y) : float(1)).mul(world.sun3d ? world.sun3d(at as unknown as Vec3, nWide as unknown as Vec3) : float(1)).mul(float(1).sub(among.mul(0.62))).toConst();
      const straight = max(ndl, 0).toConst(), round = clamp(ndl.add(0.35).div(1.35), 0, 1).mul(smoothstep(-0.3, 0.25, dot(nWide, uSun)));
      // Conserve diffuse micro-roughness shadowing when fine grain normal perturbation fades out past 9-26 m.
      const microConserve = mix(float(1).sub(gritty.mul(0.032)), float(1), near);
      const direct = uSunTint.mul(mix(straight, round, moss.mul(0.7))).mul(deepShade).mul(past).mul(microConserve).toConst();
      const seen = (world.sky ? world.sky(xz) : float(1)).toConst();
      // (Light met again in a hollow takes the hollow's colour: after Jimenez and others, 2016.)
      const a3 = albedo.mul(2.0404).sub(0.3324), b3 = albedo.mul(-4.7951).add(0.6417), c3 = albedo.mul(2.7552).add(0.6903), ho = hollow.mul(shaded).toConst();
      const again = max(vec3(ho), a3.mul(ho).add(b3).mul(ho).add(c3).mul(ho));
      const sky = uShade.mul(n.y.mul(0.42).add(0.66)).mul(seen);
      const earthlight = mix(vec3(0.17, 0.15, 0.09), vec3(0.10, 0.12, 0.04), 0.4).mul(uSunTint.mul(past.mul(0.55).add(0.2)).add(uShade.mul(0.6))).mul(clamp(float(0.55).sub(n.y.mul(0.6)), 0, 1));
      const lit = albedo.mul(direct.add(sky.add(earthlight).mul(again))).toVar();
      // Moss is a fur: it takes light in at its rim and lets the sun through its tips.
      const fur = pow(float(1).sub(ndv), 3).mul(moss).mul(hollow);
      lit.addAssign(green.mul(vec3(1.3, 1.4, 0.7)).mul(fur).mul(uSunTint.mul(past).mul(0.7).add(uShade.mul(0.5))));
      // The shine: one GGX lobe of the sun, and the sky in what is wet.
      const h = normalize(uSun.add(view)), a2 = pow(rough, 4), ndh = clamp(dot(n, h), 0, 1), dd = ndh.mul(ndh).mul(a2.sub(1)).add(1);
      const fresnel = float(0.04).add(pow(float(1).sub(clamp(dot(view, h), 0, 1)), 5).mul(0.96)), kk = rough.add(1).mul(rough.add(1)).div(8);
      const dryland = max(smoothstep(uWater.sub(0.02), uWater.add(0.01), at.y), uDrowned).toConst();
      const gleam = dryland.mul(a2).div(dd.mul(dd)).mul(fresnel).div(ndv.mul(float(1).sub(kk)).add(kk).mul(straight.mul(float(1).sub(kk)).add(kk)).mul(4));
      lit.addAssign(uSunTint.mul(min(gleam, 6)).mul(straight).mul(deepShade).mul(past).mul(float(1).sub(moss.mul(0.8))));
      const mirror = reflect(view.negate(), n), glance = float(0.04).add(pow(float(1).sub(ndv), 5).mul(0.96)).mul(max(film.mul(0.85), shine.mul(0.8).mul(float(1).sub(max(lichen, bed)))).add(0.06));
      lit.addAssign(mix(mix(vec3(0.05, 0.06, 0.03), vec3(0.030, 0.028, 0.026), shine), uShade.mul(1.7), smoothstep(-0.1, 0.35, mirror.y)).mul(glance).mul(ho).mul(seen).mul(dryland).mul(float(1).sub(moss)));
      const tinted = world.tint ? lit.mul(world.tint(xz)) : lit;
      return vec4(world.air ? world.air(tinted as unknown as Vec3, at as unknown as Vec3) : tinted, 1);
      })() as unknown as Vec4;
      return skin;
    };

    mesh = freedOnceDrawn(new THREE.Mesh(geo, makeSkin(false)));
    mesh.name = "scanned-rocks";
    fadeMesh = new THREE.Mesh(fadeGeo, makeSkin(true));
    fadeMesh.name = "scanned-rocks";
    const plain = new THREE.MeshBasicNodeMaterial({ fog: false, colorWrite: false });
    plain.name = "scanned-rocks-depth";
    plain.positionNode = stand().place;
    caster = new THREE.Mesh(geo, plain);
    caster.name = "scanned-rocks-depth";
    for (const m of [mesh, fadeMesh, caster]) m.frustumCulled = false;
    mesh.visible = !shadow;
    fadeMesh.visible = !shadow;
    caster.visible = shadow;
    group.add(mesh, fadeMesh, caster);
  }

  function dropMeshes() {
    for (const m of [mesh, fadeMesh, caster]) {
      if (!m) continue;
      group.remove(m);
      (m.material as THREE.Material).dispose();
      letGoOfNodes(m.material as THREE.Material);
    }
    mesh = fadeMesh = caster = null;
  }

  const joined = (parts: ScannedMesh[]) => {
    let v = 0, c = 0;
    for (const p of parts) { v += p.place.length / 4; c += p.index.length; }
    const place = new Int16Array(v * 4), map = new Uint16Array(v * 2), faces = new Int8Array(v * 4), index = new Uint16Array(c), u = args.array as Uint32Array;
    v = c = 0;
    parts.forEach((p, a) => {
      place.set(p.place, v * 4); map.set(p.map, v * 2); faces.set(p.normal, v * 4); index.set(p.index, c);
      for (let l = 0; l < LEVELS; l++) {
        const lv = p.levels[Math.min(l, p.levels.length - 1)], d = (a * LEVELS + l) * 5, dFade = (D + a * LEVELS + l) * 5;
        u[d] = u[dFade] = lv.corners; u[d + 2] = u[dFade + 2] = c + lv.firstCorner; u[d + 3] = u[dFade + 3] = v + lv.firstVertex;
      }
      v += p.place.length / 4;
      c += p.index.length;
    });
    args.needsUpdate = true;
    const g = new THREE.BufferGeometry(), all = new THREE.BufferAttribute(place, 4, true);
    const mapAttr = new THREE.BufferAttribute(map, 2, true), facesAttr = new THREE.BufferAttribute(faces, 4, true), idxAttr = new THREE.BufferAttribute(index, 1);
    const sphere = new THREE.Sphere(new THREE.Vector3(), 1e7), box = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
    const fg = new THREE.BufferGeometry();
    for (const target of [g, fg]) {
      // (three looks for `position`; the light a corner stands in is the fourth of the same numbers.)
      target.setAttribute("position", all);
      target.setAttribute("place", all);
      target.setAttribute("map", mapAttr);
      target.setAttribute("faces", facesAttr);
      target.setIndex(idxAttr);
      target.boundingSphere = sphere;
      target.boundingBox = box;
    }
    return { g, fg };
  };

  load(options.instances);
  const ready: Promise<boolean> = !assets.length || !canDecode() ? Promise.resolve(false) : Promise.all([
    Promise.all(assets.map(loadScannedMesh)), loadScannedPictures(sheets, options.pictureSize ?? SCANNED_PICTURE_SIZE, options.coverSize ?? SCANNED_PICTURE_SIZE),
  ]).then(([parts, got]) => {
    if (disposed) { got.colour.dispose(); got.normal.dispose(); got.cover.dispose(); return false; }
    pictures = got;
    const built = joined(parts);
    geometry = built.g;
    fadeGeometry = built.fg;
    makeMeshes(geometry, fadeGeometry, got);
    return true;
  }).catch((err) => { console.warn("webgpu-rocks: could not load the scanned rocks:", err); return false; });

  const view = cameraCullView(new THREE.PerspectiveCamera(), 0), dots = new THREE.Vector2();
  return {
    object: group, environment, detail, ready,
    get count() { return count; },
    setInstances(instances) { if (!disposed) load(instances); },
    setShadowPass(on) {
      shadow = on;
      if (mesh) mesh.visible = !on;
      if (fadeMesh) fadeMesh.visible = !on;
      if (caster) caster.visible = on;
    },
    update(renderer, camera, pictureHeight) {
      if (disposed || !mesh || !count) return;
      toCard.sweep(renderer);
      warnOfLostDraws(renderer, args.array);
      cameraCullView(camera as THREE.PerspectiveCamera, pictureHeight ?? renderer.getDrawingBufferSize(dots).y, view);
      uEye.value.copy(view.position); uAhead.value.copy(view.forward); uRight.value.copy(view.right); uUp.value.copy(view.up);
      uView.value.set(view.tanHalfX, view.tanHalfY, view.pxPerMetreAt1m, detail.frustumCull ? 1 : 0);
      uDetail.value.set(detail.tolerance * (shadow ? detail.shadowTolerance : 1), detail.minScreenPx, count, shadow ? 1 : 0);
      uSun.value.copy(environment.sun).normalize(); uSunTint.value.copy(environment.sunTint); uShade.value.copy(environment.shadeTint);
      uEnv.value.set(environment.moss, environment.lichen, environment.litter, environment.wetness); uWater.value = environment.waterLevel; uDrowned.value = environment.shineUnderWater;
      renderer.compute([reset, cull]);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      toCard.clear();
      dropMeshes();
      geometry?.dispose();
      fadeGeometry?.dispose();
      if (pictures) { pictures.colour.dispose(); pictures.normal.dispose(); pictures.cover.dispose(); }
      reset.dispose(); cull.dispose(); rows.dispose(); shown.dispose(); args.dispose();
    },
  };
}

