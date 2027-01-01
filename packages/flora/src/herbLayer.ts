// Draws the species that have a `habit` (`herbs.ts`): one mesh, one indirect draw for each shape and distance, filled by
// one compute pass. `createFlora` makes one when its species ask for it and hands it the camera, the light and the wind
// it already has; the archetypes' own renderer (engine.ts) knows nothing of it.
//
// A plant is drawn at one of three distances, or at two while it changes over: each pixel then belongs to one of them.

import * as THREE from "three/webgpu";
import {
  Discard, Fn, If, abs, atomicAdd, atomicLoad, atomicStore, attribute, bitXor, clamp, cos, cross, dFdx, dFdy, dot, float, floor, fract, frontFacing,
  fwidth, instanceIndex, int, length, max, min, mix, normalize, positionGeometry, pow, screenCoordinate, select, shiftRight, sin, smoothstep,
  sqrt, storage, texture, uint, uniformArray, uv, varyingProperty, vec2, vec3, vec4,
} from "three/tsl";
import type { FloraScanResolution } from "./atlas.ts";
import { keepAlphaWhole } from "./cutEdge.ts";
import type { FloraWorld } from "./engine.ts";
import { DRY_YEAR } from "./herbs/drySpecies.ts";
import { FOREST_RED, forestYear } from "./herbs/forestSpecies.ts";
import { worldYear } from "./herbs/worldSpecies.ts";
import { halfAttribute, indexAttribute } from "./half.ts";
import { HERB_SHADE, HERB_SHADES, HERB_SETUP, growHerb, herbSheets } from "./herbs.ts";
import { PETAL_AGE, TWO_TONED, wildYear } from "./herbs/wildSpecies.ts";
import { type HerbAtlas, acquireHerbAtlas, placeholderHerbAtlas, planHerbAtlas } from "./herbScans.ts";
import { warnOfLostDraws } from "./lostDraws.ts";
import { cardOnly, freedOnceDrawn, letGoOfNodes } from "./release.ts";
import { FLORA_STRIDE } from "./scatter.ts";
import { FLORA_ARCHETYPES, FLORA_SPECIES, type FloraHabit, type FloraSpecies, MAX_FLORA_SPECIES, WOODY_HABITS, evalFloraSeason } from "./species.ts";
import { FLORA_WIND_PRESETS, evalGustEnvelopeGpu, evalWorldGustPhaseGpu, rotateByBendVecGpu } from "./wind.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

/** What the layer takes from `createFlora`: its uniforms, kept up to date there. */
export interface HerbShared {
  world?: FloraWorld;
  camPos: Vec3; camFwd: Vec3; camRight: Vec3; camUp: Vec3;
  /** (half width and half height of the view at 1 m, pixels in a metre at 1 m, day of the year). */
  frustum: Vec4;
  /** (range, density, cull to the view, least height in pixels). */
  detail: Vec4;
  lodDistance: Float;
  shadowPass: Float;
  /** How far the pattern by which one level hands over to the next is moved on this frame. */
  pattern: Float;
  sun: Vec3; sunTint: Vec3; shadeTint: Vec3;
  /** (way x, way z, speed, time). */
  wind: Vec4;
  /** (step, gust phase, speed, forces). */
  windStep: Vec4;
  /** (wet, snow). */
  wetSnow: Vec2;
  /** Things pushed into the plants: (bend x, bend z, height, clearing). */
  thingDeform(base: Vec3, radius: Float, height: Float, archetype: Float): Vec4;
  /** Gusts of the scene's own: (x, z, how near). */
  localForces(x: Float, z: Float): Vec3;
}

export interface HerbLayer {
  readonly object: THREE.Mesh;
  readonly habits: readonly FloraHabit[];
  readonly ready: Promise<boolean>;
  /** Plants to draw: `rows` are places in `instances`, `ids` what `show` calls them. */
  load(instances: Float32Array, species: readonly FloraSpecies[], rows: readonly number[], ids: readonly number[]): void;
  /** Draw only the plants whose bit is set in `mask`, or all. */
  show(mask: Uint32Array | null): void;
  /** The passes to run this frame, none if there is nothing to draw. */
  passes(renderer: THREE.Renderer, day: number, visible: Record<string, boolean>): THREE.ComputeNode[];
  readonly allPasses: readonly THREE.ComputeNode[];
  dispose(): void;
}

const TIERS = 3;
/** Shapes grown of each kind. */
export const HERB_VARIANTS = 4;
/** The species a habit's pictures and sizes were made for: the shipped one. */
const HABIT_MODEL = new Map<FloraHabit, FloraSpecies>((Object.values(FLORA_SPECIES) as FloraSpecies[]).filter((s) => s.habit).map((s) => [s.habit!, s]));
export const herbModel = (habit: FloraHabit): FloraSpecies | undefined => HABIT_MODEL.get(habit);
/** What a picture's colour is multiplied by, linear, for a species of colour `wanted` where the habit's own has `shipped`. */
export function herbTint(wanted: string, shipped: string): [number, number, number] {
  const p = new THREE.Color(wanted), q = new THREE.Color(shipped), k = (x: number, y: number) => Math.min(5, Math.max(0.1, (x + 0.004) / (y + 0.004)));
  return [k(p.r, q.r), k(p.g, q.g), k(p.b, q.b)];
}

/** What a leaf that turns red is, times how light it was: scarlet, or the darker crimson. */
export const REDS = [[2.15, 0.44, 0.17], [1.55, 0.2, 0.15]] as const;

/** How far into a spell of the year a day is: [first day, full, last full day, over], over the new year too. */
const spell = (w: readonly [number, number, number, number] | undefined, day: number) => {
  const at = (d: number) => { if (!w) return 0; const u = Math.min(1, Math.max(0, d < w[2] ? (d - w[0]) / (w[1] - w[0]) : (w[3] - d) / (w[3] - w[2]))); return u * u * (3 - 2 * u); };
  return Math.max(at(day), at(day + 365));
};

/** What there is of a herb on a day: how far it has grown, and the shares of its leaves, flowers and fruit; how yellow it is. */
export function evalHerbYear(sp: Pick<FloraSpecies, "season" | "habit">, day: number): { scale: number; leaf: number; bloom: number; fruit: number; autumn: number } {
  const forest = sp.habit && forestYear(sp.habit, sp.season, day);
  if (forest) return forest;
  const world = sp.habit && worldYear(sp.habit, sp.season, day);
  if (world) return world;
  const own = sp.season === "evergreen" && sp.habit !== undefined ? DRY_YEAR[sp.habit] : undefined;
  if (own) return { scale: 1, leaf: 1, bloom: spell(own.bloom, day), fruit: spell(own.fruit, day), autumn: 0 };
  const s = (sp.habit && wildYear(sp.habit, day)) ?? evalFloraSeason(sp.season, day), woody = sp.habit !== undefined && WOODY_HABITS.has(sp.habit);
  const fruit = sp.season === "evergreen" ? 0 : Math.max(s.bloom, s.autumn > 0 && day > 200 ? 1 : 0);
  if (!woody) return { scale: s.scale, leaf: (s as { leaf?: number }).leaf ?? 1, bloom: s.bloom, fruit, autumn: s.autumn };
  const grown = Math.min(1, Math.max(0, (s.scale - 0.4) / 0.55));
  return { scale: 1, leaf: grown, bloom: s.bloom, fruit: fruit * (day > 200 ? Math.min(1, grown * 2) : 1), autumn: s.autumn };
}

interface Shapes { geometry: THREE.BufferGeometry; ranges: { index: number; count: number; vertex: number }[] }

/** Every shape of the kinds at every distance in one set of buffers, in draw order: distance, kind, shape. */
export function buildHerbShapes(habits: readonly FloraHabit[], sheets: readonly string[], columns: number, rows: number): Shapes {
  const grown = habits.flatMap((h) => Array.from({ length: HERB_VARIANTS }, (_, v) => growHerb(h, v + 1)));
  const meshes = [0, 1, 2].flatMap((t) => grown.map((g) => g[t]));
  let n = 0, m = 0;
  for (const g of meshes) { n += g.position.length / 3; m += g.index.length; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uvs = new Uint16Array(n * 2), part = new Float32Array(n * 4), sway = new Float32Array(n * 2), index = new Uint32Array(m), ranges: Shapes["ranges"] = [];
  let v = 0, i = 0;
  for (const g of meshes) {
    ranges.push({ index: i, count: g.index.length, vertex: v });
    pos.set(g.position, v * 3); nor.set(g.normal, v * 3); part.set(g.part, v * 4); sway.set(g.sway, v * 2); index.set(g.index, i);
    for (let k = 0; k < g.sheet.length; k++) {
      const s = sheets.indexOf(g.sheet[k]);
      uvs[(v + k) * 2] = Math.round((((s % columns) + g.uv[k * 2]) / columns) * 65535);
      uvs[(v + k) * 2 + 1] = Math.round(((Math.floor(s / columns) + g.uv[k * 2 + 1]) / rows) * 65535);
    }
    v += g.position.length / 3; i += g.index.length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("aHerbNormal", halfAttribute(nor, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2, true));
  geometry.setAttribute("aHerbPart", halfAttribute(part, 4));
  geometry.setAttribute("aHerbSway", halfAttribute(sway, 2));
  geometry.setIndex(indexAttribute(index));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1e7, -1e7, -1e7), new THREE.Vector3(1e7, 1e7, 1e7));
  return { geometry, ranges };
}

export const herbHabitsOf = (species: readonly FloraSpecies[]): FloraHabit[] => [...new Set(species.flatMap((s) => (s.habit ? [s.habit] : [])))];

export function createHerbLayer(shared: HerbShared, habits: readonly FloraHabit[], room: number, scans: FloraScanResolution | false): HerbLayer {
  const { world, camPos, frustum, detail, shadowPass } = shared;
  const sheets = [...new Set(habits.flatMap(herbSheets))].sort(), plan = planHerbAtlas(sheets);
  const { geometry, ranges } = buildHerbShapes(habits, sheets, plan.columns, plan.rows);
  const GROUPS = habits.length * HERB_VARIANTS, DRAWS = GROUPS * TIERS;

  const rowsOf = () => Array.from({ length: MAX_FLORA_SPECIES }, () => new THREE.Vector4());
  // (tint of the leaves, give in the wind) (of the stems, first group) (of flowers and fruit, less than 0 for one of TWO_TONED; archetype)
  const leafRow = rowsOf(), stemRow = rowsOf(), headRow = rowsOf();
  // (grown, leaves, flowers, fruit) (yellow, or less than 0 red, shown, range, heights off it keeps its best shape) (nominal radius and height, first and second change of distance)
  const yearRow = rowsOf(), tellRow = rowsOf(), sizeRow = rowsOf();
  const uLeaf = uniformArray(leafRow, "vec4"), uStem = uniformArray(stemRow, "vec4"), uHead = uniformArray(headRow, "vec4"), uYear = uniformArray(yearRow, "vec4"), uTell = uniformArray(tellRow, "vec4"), uSize = uniformArray(sizeRow, "vec4");
  const row = (u: typeof uLeaf, i: THREE.Node<"int">) => u.element(i) as unknown as Vec4;

  // --- the pictures ---
  let atlas: HerbAtlas = placeholderHerbAtlas(plan), gone = false;
  const uv0 = uv() as unknown as Vec2;
  const albedoAt = texture(atlas.albedo, uv0), bumpsAt = texture(atlas.normal, uv0);
  const ready: Promise<boolean> = scans === false ? Promise.resolve(false) : acquireHerbAtlas(plan, scans).then((got) => {
    if (!got) return false;
    if (gone) { got.release(); return false; }
    atlas.release();
    atlas = got;
    albedoAt.value = got.albedo;
    bumpsAt.value = got.normal;
    return true;
  });

  // --- what is drawn ---
  const toCard = cardOnly(), args = new Uint32Array(DRAWS * 5);
  ranges.forEach((r, d) => { args[d * 5] = r.count; args[d * 5 + 2] = r.index; args[d * 5 + 3] = r.vertex; });
  const drawArgs = new THREE.IndirectStorageBufferAttribute(args, 5), drawStore = storage(drawArgs, "uint", DRAWS * 5).toAtomic();
  geometry.setIndirect(drawArgs, Array.from({ length: DRAWS }, (_, d) => d * 20));
  const reset = Fn(() => { atomicStore(drawStore.element(instanceIndex.mul(uint(5)).add(uint(1))), uint(0)); })().compute(DRAWS).setName("flora-herb-reset");

  /**
   * How near a plant changes to its plainer shapes (m), its own size and the shadow's coarser view told in. However short
   * `lodDistance` is, a tall one keeps its better shapes for so many times its height: a sapling fills the picture where clover is a few dots.
   */
  const changes = (size: Vec4, tell: Vec4, height: Float) => {
    const coarser = select(shadowPass.greaterThan(0.5), float(0.5), float(1));
    return max(vec2(size.z, size.w).mul(shared.lodDistance.div(22)), vec2(tell.w, max(tell.w.mul(1.5), 5)).mul(height)).mul(coarser);
  };

  let capacity = 0, count = 0;
  let inAttr!: THREE.StorageBufferAttribute, shownAttr!: THREE.StorageBufferAttribute, outAttr!: THREE.StorageBufferAttribute, cull!: THREE.ComputeNode, material!: THREE.MeshBasicNodeMaterial;
  const object = freedOnceDrawn(new THREE.Mesh(geometry));
  object.name = "flora-herbs";
  object.frustumCulled = false;
  object.visible = false;

  const makeCull = () => {
    const src = storage(inAttr, "vec4", capacity * 2).toReadOnly(), shown = storage(shownAttr, "uint", Math.ceil(capacity / 32)).toReadOnly(), out = storage(outAttr, "vec4", capacity * TIERS * 2);
    return Fn(() => {
      const i = instanceIndex;
      If(shown.element(i.div(uint(32))).bitAnd(uint(1).shiftLeft(i.mod(uint(32)))).notEqual(uint(0)), () => {
        const p0 = src.element(i.mul(uint(2))).toConst(), p1 = src.element(i.mul(uint(2)).add(uint(1))).toConst(), sp = int(p0.w.add(0.5)).toConst();
        const year = row(uYear, sp).toConst(), tell = row(uTell, sp).toConst(), size = row(uSize, sp).toConst(), at = vec3(p0.x, p0.y, p0.z);
        const off = at.sub(camPos).toConst(), away = length(off).toConst(), range = tell.z.mul(detail.x), bound = max(p1.x, p1.y).mul(1.35).toConst(), ahead = dot(off, shared.camFwd), z = max(ahead, float(0.5));
        const inView = detail.z.lessThan(0.5).or(ahead.greaterThan(bound.negate()).and(abs(dot(off, shared.camRight)).lessThan(z.mul(frustum.x).add(bound.mul(1.6)))).and(abs(dot(off, shared.camUp)).lessThan(z.mul(frustum.y).add(bound.mul(1.6)))));
        const seen = max(p1.x, p1.y).mul(year.x).mul(frustum.z).div(max(away, float(0.25))).greaterThanEqual(detail.w);
        If(tell.y.greaterThan(0.5).and(away.lessThan(range)).and(year.x.greaterThan(0.03)).and(fract(p1.w.mul(0.61803398875)).lessThanEqual(detail.y)).and(seen).and(inView), () => {
          const group = uint(row(uStem, sp).w.add(0.5)).add(uint(floor(abs(p1.w).add(0.5))).mod(uint(HERB_VARIANTS))).toConst(), d = changes(size, tell, p1.x).toConst();
          const put = (tier: number) => {
            const draw = uint(tier * GROUPS).add(group), slot = atomicLoad(drawStore.element(draw.mul(uint(5)).add(uint(4)))).add(atomicAdd(drawStore.element(draw.mul(uint(5)).add(uint(1))), uint(1)));
            out.element(slot.mul(uint(2))).assign(vec4(at, p0.w.add(tier * 1000)));
            out.element(slot.mul(uint(2)).add(uint(1))).assign(p1);
          };
          If(away.lessThan(d.x.mul(1.12)), () => put(0));
          If(away.greaterThan(d.x.mul(0.88)).and(away.lessThan(d.y.mul(1.12))), () => put(1));
          If(away.greaterThan(d.y.mul(0.88)), () => put(2));
        });
      });
    })().compute(1).setName("flora-herb-cull");
  };

  const makeMaterial = () => {
    const mat = keepAlphaWhole(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: !world?.air, alphaToCoverage: true }));
    mat.name = "flora-herbs";
    const got = storage(outAttr, "vec4", capacity * TIERS * 2).toReadOnly();
    const vAt = varyingProperty("vec3", "vHerbAt"), vNormal = varyingProperty("vec3", "vHerbNormal"), vTint = varyingProperty("vec3", "vHerbTint");
    // (shade, own number, sky seen, how much of a too thin stem is there; 1 to 2, how waxy the part is; 3 to 4, how dead; 6 to 7, a flat picture of a twig, and how dead that is) (this distance's pixels from, to; the plant's own number; yellow, or less than 0 red)
    const vPart = varyingProperty("vec4", "vHerbPart"), vShare = varyingProperty("vec4", "vHerbShare");

    mat.positionNode = Fn(() => {
      const a0 = got.element(instanceIndex.mul(uint(2))).toConst(), a1 = got.element(instanceIndex.mul(uint(2)).add(uint(1))).toConst();
      const tier = floor(a0.w.div(1000).add(1e-4)).toConst(), sp = int(a0.w.sub(tier.mul(1000)).add(0.5)).toConst();
      const leaf = row(uLeaf, sp).toConst(), stem = row(uStem, sp).toConst(), head = row(uHead, sp).toConst(), year = row(uYear, sp).toConst(), tell = row(uTell, sp).toConst(), size = row(uSize, sp).toConst();
      const part = (attribute("aHerbPart", "vec4") as unknown as Vec4).toConst(), sway = (attribute("aHerbSway", "vec2") as unknown as Vec2).toConst(), nor = (attribute("aHerbNormal", "vec3") as unknown as Vec3).toConst(), local = positionGeometry as unknown as Vec3;
      const setup = floor(part.x.div(HERB_SHADES).add(0.01)).toConst(), shade = part.x.sub(setup.mul(HERB_SHADES)).toConst(), base = vec3(a0.x, a0.y, a0.z).toConst(), seed = fract(a1.w.mul(0.754877)).toConst();

      // Is this leaf, flower or berry there today?
      const isLeaf = shade.equal(HERB_SHADE.leaf), isHead = shade.equal(HERB_SHADE.flower).or(shade.equal(HERB_SHADE.heart)), isFruit = shade.equal(HERB_SHADE.fruit);
      const there = select(isLeaf, year.y, select(isHead, year.z, select(isFruit, year.w, select(shade.equal(HERB_SHADE.seed), abs(tell.x), float(1))))).mul(1.02).greaterThan(part.y.mul(0.98).add(0.02));

      const away = length(base.sub(camPos)).toConst(), range = tell.z.mul(detail.x), d = changes(size, tell, a1.x).toConst();
      const to1 = smoothstep(d.x.mul(0.88), d.x.mul(1.12), away), to2 = smoothstep(d.y.mul(0.88), d.y.mul(1.12), away), keep = float(1).sub(smoothstep(range.mul(0.82), range, away));
      const from = select(tier.lessThan(0.5), to1, select(tier.lessThan(1.5), to2, float(0))), until = select(tier.lessThan(0.5), float(1), select(tier.lessThan(1.5), to1, to2)).mul(keep);

      // Its place: grown, leaning with the wind and anything pushing it.
      const deform = shared.thingDeform(base, a1.y, a1.x, head.w).toConst();
      const wide = a1.y.div(size.x).mul(year.x).toConst(), tall = a1.x.div(size.y).mul(year.x).mul(deform.z).mul(deform.w).toConst(), cy = cos(a1.z).toConst(), sy = sin(a1.z).toConst();
      const turn = (v: Vec3) => vec3(v.x.mul(cy).sub(v.z.mul(sy)), v.y, v.x.mul(sy).add(v.z.mul(cy)));
      const isBand = setup.equal(HERB_SETUP.band), isCard = setup.equal(HERB_SETUP.card), up = select(isCard, nor.y.mul(tall), float(0));
      const p = turn(vec3(local.x.mul(wide), local.y.mul(tall), local.z.mul(wide)).add(vec3(0, up, 0))).toVar(), n = turn(nor).toVar();

      const way = normalize(vec2(shared.wind.x, shared.wind.y).add(vec2(1e-4, 0))).toConst(), speed = max(shared.wind.z, float(0)), press = clamp(speed.div(10), float(0), float(1.4)).toConst();
      const shelter = world?.windShelter ? clamp(world.windShelter(vec2(base.x, base.z)), float(0), float(1)) : float(1), give = leaf.w.mul(shelter).toConst();
      // (Each stem a little behind or ahead of its neighbours, over the shared gust.)
      const phase = evalWorldGustPhaseGpu(base.x, base.z, way, shared.windStep.y).add(seed.mul(0.9)).toConst(), gust = evalGustEnvelopeGpu(phase, seed);
      const nod = sin(shared.wind.w.mul(float(2.1).add(seed)).add(seed.mul(40)).add(p.x.add(p.z).mul(1.5))).mul(0.16), cross0 = sin(shared.wind.w.mul(1.37).add(seed.mul(17))).mul(0.2);
      const force = shared.localForces(base.x, base.z).toConst(), lean = press.mul(float(0.28).add(gust.mul(0.6)).add(nod)).mul(give);
      const high = clamp(p.y.div(max(size.y, float(0.05))), float(0), float(1.1)).toConst(), weight = high.mul(float(0.45).add(high.mul(0.55)));
      const bend = vec2(way.x, way.y).mul(lean).add(vec2(way.y.negate(), way.x).mul(lean.mul(cross0))).add(vec2(force.x, force.y).mul(give)).add(vec2(deform.x, deform.y)).mul(weight).toConst();
      p.assign(rotateByBendVecGpu(p, bend));
      If(isCard.not(), () => { n.assign(rotateByBendVecGpu(n, bend)); });

      const eye = select(shadowPass.greaterThan(0.5), shared.sun, normalize(camPos.sub(base.add(p)))).toConst(), thin = float(1).toVar();
      If(isBand, () => {
        const side = normalize(cross(n, eye).add(vec3(1e-5, 0, 0))), half = part.w.mul(wide), least = away.div(max(frustum.z, float(1))).mul(0.62), w = max(abs(half), select(shadowPass.greaterThan(0.5), float(0.002), least)), hand = select(half.lessThan(0), float(-1), float(1));
        p.addAssign(side.mul(w.mul(hand)));
        // Preserve true sub-pixel stem area instead of clamping at 0.3 (which inflated thin meadow stems 4-8x past 10 m).
        thin.assign(clamp(abs(half).div(w), float(0.01), float(1)));
        n.assign(normalize(eye.mul(0.62).add(side.mul(hand.mul(0.78)))));
      }).ElseIf(isCard, () => {
        const flat = normalize(vec3(eye.x, 0, eye.z).add(vec3(1e-5, 0, 0))), side = vec3(flat.z, 0, flat.x.negate());
        p.addAssign(side.mul(nor.x.mul(wide)));
        n.assign(normalize(flat.mul(0.55).add(vec3(0, 0.75, 0)).add(side.mul(nor.x.sign().mul(0.35)))));
      }).Else(() => {
        // (What stands higher than 2 m has larger leaves, and they swing slower.)
        const flap = sin(shared.wind.w.mul(speed.mul(0.55).add(4.5)).mul(min(sqrt(float(2).div(size.y)), float(1))).add(sway.y).add(seed.mul(30))).mul(sway.x).mul(press.mul(2.2)).mul(shelter);
        p.addAssign(n.mul(flap));
        thin.assign(select(part.w.greaterThan(0.99), part.w.add(2), max(part.w.negate(), float(0)).add(1))); // (SPRAY comes out as 6)
      });
      vAt.assign(base.add(p));
      vNormal.assign(n);
      vPart.assign(vec4(shade, part.y, part.z, thin));
      vShare.assign(vec4(from, until, seed, tell.x));
      // (The young leaves at the top are paler and yellower than the old ones low down.)
      const youth = mix(vec3(1, 1, 1), mix(vec3(0.76, 0.82, 0.96), vec3(1.34, 1.26, 0.92), smoothstep(float(0.1), float(1), high)), smoothstep(float(0.3), float(0.6), size.y));
      vTint.assign(select(isLeaf.or(shade.equal(HERB_SHADE.water)).or(shade.equal(HERB_SHADE.spine)).or(shade.equal(HERB_SHADE.wool)).or(shade.equal(HERB_SHADE.flesh)), leaf.xyz.mul(select(isLeaf, youth, vec3(1, 1, 1))), select(shade.equal(HERB_SHADE.stem).or(shade.equal(HERB_SHADE.skin)), stem.xyz, head.xyz)));
      return select(there, base.add(p), base);
    })() as unknown as Vec3;

    mat.colorNode = Fn(() => {
      const x = uint(screenCoordinate.x), y = uint(screenCoordinate.y), h0 = bitXor(x.mul(uint(0x27d4eb2d)), y.mul(uint(0x165667b1))), h1 = bitXor(h0, shiftRight(h0, uint(15))).mul(uint(0x2c1b3c6d)), h2 = bitXor(h1, shiftRight(h1, uint(12)));
      const pixel = fract(float(h2.bitAnd(uint(0xffff))).div(65536).add(shared.pattern));
      const shade = floor(vPart.x.add(0.5)).toConst(), photo = (albedoAt as unknown as Vec4).toConst(), bumps = (bumpsAt as unknown as Vec4).toConst();
      const isSkin = shade.equal(HERB_SHADE.skin), isStem = shade.equal(HERB_SHADE.stem).or(isSkin), isLeaf = shade.equal(HERB_SHADE.leaf), isFlower = shade.equal(HERB_SHADE.flower), isWater = shade.equal(HERB_SHADE.water).or(shade.equal(HERB_SHADE.flesh)), isSpine = shade.equal(HERB_SHADE.spine), isWool = shade.equal(HERB_SHADE.wool), isDry = isSpine.or(isSkin).or(isWool).or(shade.equal(HERB_SHADE.flesh)).toConst();
      const dpx = dFdx(vAt).toConst(), dpy = dFdy(vAt).toConst(), dux = dFdx(uv0).toConst(), duy = dFdy(uv0).toConst();
      const soft = fwidth(photo.a).toConst();
      // The cut-out's edge, half a pixel wide whatever the distance (a whole one lets the ground through a leaf of small
      // leaflets, and is right for the froth of a flower head); the card spreads it over its samples.
      const share = min(vPart.w, float(1)).toConst();
      // (A flat picture of a leafy twig that the eye looks along is no twig but a comb of lines: it gives way to those that face it. A shadow asks nothing of the eye.
      // A host that gathers frames has one sample to a dot and leaves dots out instead, others in each.)
      const facingEye = select(vPart.w.greaterThan(5).and(shadowPass.lessThan(0.5)), smoothstep(float(0.08), float(0.2), abs(dot(normalize(cross(dpx, dpy)), normalize(camPos.sub(vAt))))), float(1)).toConst(), gathers = shared.pattern.greaterThan(0);
      const photoCut = clamp(photo.a.sub(0.4).div(max(soft.mul(select(isLeaf.or(isWater).or(isWool), float(0.5), float(1.1))), float(0.08))).add(0.5), float(0), float(1)).toConst();
      // Area-preserving stochastic coverage for sub-pixel bands/spines under temporal accumulation:
      // discard (1 - share) of pixels and keep surviving pixels at full cover so alphaToCoverage never double-attenuates;
      // without temporal accumulation (`shared.pattern == 0`), keep smooth MSAA alphaToCoverage (`cover = share`).
      const thinStoch = gathers.and(shadowPass.lessThan(0.5)).and(isStem.or(isSpine)).and(share.lessThan(0.995)).toConst();
      const cover = select(isStem, select(thinStoch, float(1), share), photoCut.mul(select(isSpine.and(thinStoch.not()), share, float(1)))).mul(select(gathers, float(1), facingEye)).toConst();
      Discard(gathers.and(fract(pixel.mul(1.618).add(0.37)).greaterThanEqual(facingEye)));
      Discard(pixel.lessThan(vShare.x).or(pixel.greaterThanEqual(vShare.y)));
      // (A stem too thin for the shadow's dots darkens as many of them as it is wide: left out, a brush of fine rods would cast none.)
      Discard(cover.lessThan(select(shadowPass.greaterThan(0.5), select(isStem, min(fract(pixel.mul(1.618).add(0.37)), float(0.45)), float(0.45)), float(0.01))));
      const stemHash = fract(screenCoordinate.x.mul(0.754877666).add(screenCoordinate.y.mul(0.569840291)).add(shared.pattern).add(vPart.y.mul(17.31)).add(vShare.z.mul(31.73)));
      Discard(thinStoch.and(stemHash.greaterThanEqual(share)));
      const out = vec3(0, 0, 0).toVar();
      If(shadowPass.lessThan(0.5), () => {
        const view = normalize(camPos.sub(vAt)).toConst(), n0 = normalize(vNormal).toConst(), under = isLeaf.or(isFlower).or(isWool).and(frontFacing.not());
        const face = select(isSpine, normalize(n0.add(view)), select(under.or(isStem.not().and(isLeaf.not()).and(isFlower.not()).and(dot(n0, view).lessThan(0))), n0.negate(), n0)).toConst();
        // The picture's own ribs and folds, laid on the surface (its directions from the picture's place on it).
        const across = cross(dpy, face), along = cross(face, dpx), tu = across.mul(dux.x).add(along.mul(duy.x)), tv = across.mul(dux.y).add(along.mul(duy.y)), big = max(max(dot(tu, tu), dot(tv, tv)), float(1e-20)), rib = bumps.xy.sub(0.5).mul(1.5);
        const n = normalize(face.add(tu.mul(rib.x).add(tv.mul(rib.y)).div(sqrt(big)))).toConst();

        const own = vPart.y, plant = vShare.z, yellow = abs(vShare.w), red = vShare.w.lessThan(0);
        const waxy = select(vPart.w.greaterThan(2.5), float(0), clamp(vPart.w.sub(1), float(0), float(1))).toConst(), dead = clamp(select(vPart.w.greaterThan(5), vPart.w.sub(6), vPart.w.sub(3)), float(0), float(1)).toConst();
        const twoToned = vTint.x.lessThan(0).toConst(), petal = max(photo.b.sub(max(photo.r, photo.g)), float(0)).toConst();
        // (Of two colours: no two plants of one quite the same, some bluer and some redder.)
        const raw = select(twoToned, photo.rgb.sub(vec3(0, 0, petal)).add(petal.mul(vTint.abs()).mul(mix(vec3(0.84, 0.97, 1.04), vec3(1.18, 0.95, 0.96), plant))), photo.rgb.mul(vTint)).toVar();
        // No two leaves the same: lighter and yellower, or darker and bluer; and no two plants.
        const shift = own.sub(0.5).mul(0.9).add(plant.sub(0.5).mul(0.5)).toConst(), vary = select(isFlower, float(0.25), float(1));
        raw.mulAssign(select(twoToned.and(isFlower), mix(vec3(...PETAL_AGE.old), vec3(1, 1, 1), smoothstep(float(0), float(PETAL_AGE.faded), own)), mix(vec3(1, 1, 1), select(shift.greaterThan(0), vec3(1.32, 1.18, 0.86), vec3(0.72, 0.82, 0.98)), clamp(abs(shift).mul(1.5).mul(vary), float(0), float(1)))));
        const light = dot(raw, vec3(0.2126, 0.7152, 0.0722));
        raw.assign(mix(raw, light.mul(select(own.greaterThan(0.55), select(red, vec3(...REDS[0]), vec3(1.75, 1.05, 0.24)), select(red, vec3(...REDS[1]), vec3(1.5, 0.86, 0.34)))), clamp(yellow.mul(1.5).sub(own.mul(0.5)), float(0), float(0.92)).mul(select(isStem.and(red), float(0.25), select(isLeaf.or(isStem).or(isWater), float(1), float(0.5))))));
        raw.assign(select(under.and(isLeaf), mix(raw, light.mul(vec3(1.05, 1.25, 0.82)), float(0.4).mul(float(1).sub(dead)).mul(select(red, float(1).sub(yellow.mul(0.8)), float(1)))), raw));
        raw.assign(mix(raw, vec3(0.86, 0.9, 0.96), clamp(smoothstep(float(0.3), float(0.85), n.y).mul(shared.wetSnow.y), float(0), float(0.9))));
        const wet = clamp(shared.wetSnow.x, float(0), float(1)), albedo = raw.mul(float(1).sub(wet.mul(0.18))).toConst();

        const xz = vec2(vAt.x, vAt.z), open = vPart.z.mul(mix(float(0.55), float(1), bumps.z)).toConst();
        const sunHere = (world?.sun ? world.sun(xz) : float(1)).mul(world?.sun3d ? world.sun3d(vAt, face) : float(1)).toConst(), sky = world?.sky ? world.sky(xz) : float(1), leafTint = world?.tint ? world.tint(xz) : vec3(1, 1, 1);
        const wrap = select(isFlower, float(0.85), select(isStem.or(isLeaf).or(isWater), float(0.25), float(0.6))), facing = dot(n, shared.sun).toConst(), direct = clamp(facing.add(wrap).div(wrap.add(1)), float(0), float(1)).mul(mix(float(0.42), float(1), smoothstep(float(0.05), float(0.62), open)));
        // (A petal in the shade is lit by its neighbours as well, or the sky alone turns every pink one violet.)
        // (An upright leaf sees half the sky, and through it comes some of what falls on its other side, yellower.)
        const skyFill = shared.shadeTint.mul(select(isLeaf, vec3(0.7, 0.72, 0.42), select(isFlower, vec3(0.92, 0.82, 0.64), select(isStem, select(isSkin, vec3(0.74, 0.7, 0.54), vec3(0.42, 0.42, 0.42)), select(isDry, vec3(0.72, 0.67, 0.46), vec3(0.72, 0.68, 0.6))))).add(max(n.y, float(0)).mul(vec3(0.5, 0.5, 0.42)))).mul(sky), dim = pow(vec3(open, open, open), max(vec3(0.3, 0.3, 0.3), vec3(1, 1, 1).sub(albedo.mul(0.6)))).toConst();
        const lit = albedo.mul(leafTint).mul(mix(skyFill, shared.sunTint, clamp(direct.mul(0.9).add(0.08).mul(sunHere), float(0), float(1)))).mul(dim).toVar();
        // Bare dry ground is pale: what stands on it is lit from below as well.
        const ground = select(isDry, max(shared.sun.y, float(0)).mul(float(0.5).sub(n.y.mul(0.5))), float(0)).mul(world?.sun ? world.sun(xz) : float(1));
        lit.addAssign(albedo.mul(shared.sunTint).mul(vec3(0.42, 0.32, 0.2)).mul(ground).mul(dim));
        // Light that comes through a leaf from behind, and straight at the eye when the sun stands behind the plant.
        const low = smoothstep(float(0.54), float(0.06), shared.sun.y), ahead = pow(max(dot(view, shared.sun.negate()), float(0)), float(3)), through = max(facing.negate(), float(0)).mul(0.62).add(ahead.mul(float(0.3).add(low.mul(0.35))));
        const thinness = select(isLeaf, float(1), select(isFlower.or(isSpine), float(0.95), select(isWool, float(0.6), float(0))));
        lit.addAssign(albedo.mul(select(isFlower.or(isSpine).or(isWool), vec3(1.05, 1.02, 0.9), mix(vec3(1.26, 1.44, 0.44), vec3(0.95, 0.82, 0.6), dead))).mul(shared.sunTint).mul(through).mul(thinness).mul(sunHere).mul(mix(float(0.35), float(1), open)));
        // A leaf's skin: a soft shine of the sun, and of the sky where it is seen along its face.
        // (A waxy one is a weak mirror: a small hard sun, and the sky it leans toward, the more of it the flatter one looks along the leaf.)
        const half = normalize(shared.sun.add(view)), rough = mix(select(isWater, float(0.26), select(isStem, float(0.55), float(0.46))), float(0.33), waxy).sub(wet.mul(mix(float(0.2), float(0.1), waxy))), a2 = pow(max(rough, float(0.12)), float(4)), nh = max(dot(n, half), float(0)), q = nh.mul(nh).mul(a2.sub(1)).add(1);
        const shine = a2.div(q.mul(q).mul(Math.PI)).mul(0.04).mul(mix(select(isFlower, float(0.1), float(0.34)), float(0.95), waxy)).mul(sunHere).mul(open), edge = pow(clamp(float(1).sub(abs(dot(n, view))), float(0), float(1)), float(4));
        lit.addAssign(shared.sunTint.mul(min(shine, mix(float(0.9), float(1.3), waxy))));
        const mirror = pow(clamp(float(1).sub(abs(dot(n, view))), float(0), float(1)), float(5)).mul(0.96).add(0.04), above = smoothstep(float(-0.05), float(0.7), n.y.mul(dot(n, view)).mul(2).sub(view.y));
        lit.addAssign(shared.shadeTint.mul(mirror.mul(above).mul(waxy)).mul(sky).mul(open));
        lit.addAssign(shared.shadeTint.mul(edge.mul(0.09).add(0.012)).mul(select(isFlower, float(0.3), float(1))).mul(sky).mul(open).mul(max(n.y.mul(0.5).add(0.5), float(0))));
        out.assign(world?.air ? world.air(lit, vAt) : lit);
      });
      return vec4(out, cover);
    })() as unknown as Vec4;
    return mat;
  };

  const size = (wanted: number) => {
    capacity = Math.max(1, wanted);
    inAttr?.dispose(); shownAttr?.dispose(); outAttr?.dispose(); cull?.dispose();
    const old = material;
    inAttr = new THREE.StorageBufferAttribute(new Float32Array(capacity * FLORA_STRIDE), 4);
    shownAttr = new THREE.StorageBufferAttribute(new Uint32Array(Math.ceil(capacity / 32)).fill(0xffffffff), 1);
    outAttr = toCard.add(new THREE.StorageBufferAttribute(capacity * TIERS * 2, 4));
    cull = makeCull();
    material = makeMaterial();
    object.material = material;
    if (old) { old.dispose(); letGoOfNodes(old); }
  };
  size(room);

  let species: readonly FloraSpecies[] = [], ids: readonly number[] = [];
  const loadSpecies = (list: readonly FloraSpecies[]) => {
    species = list;
    list.forEach((sp, i) => {
      if (!sp.habit) return;
      const model = HABIT_MODEL.get(sp.habit) ?? sp;
      const tint = (to: THREE.Vector4, a: string, b: string, w: number) => { to.set(...herbTint(a, b), w); };
      const wind = FLORA_WIND_PRESETS[sp.archetype], tallest = Math.max(sp.height, sp.radius), near = Math.min(1.35, Math.max(0.42, Math.sqrt(tallest)));
      // (Stiffness 1 is a post: nothing that goes by bends it, and a gale moves its top a hand's breadth.)
      const post = sp.stiffness >= 1;
      tint(leafRow[i], sp.foliageColor, model.foliageColor, sp.habit === "lily" ? 0 : post ? 0.012 : Math.max(0.12, wind.drag) * (1 - 0.8 * sp.stiffness));
      tint(stemRow[i], sp.baseColor, model.baseColor, habits.indexOf(sp.habit) * HERB_VARIANTS);
      tint(headRow[i], sp.accentColor, model.accentColor, FLORA_ARCHETYPES.indexOf(post ? "deadwood" : sp.archetype));
      if (TWO_TONED.has(sp.habit)) headRow[i].x *= -1;
      sizeRow[i].set(model.radius, model.height, 9 * near, 30 * near);
    });
    for (const u of [uLeaf, uStem, uHead, uSize]) u.needsUpdate = true;
  };

  return {
    object, habits, ready,
    get allPasses() { return [reset, cull]; },
    load(instances, list, rows, names) {
      loadSpecies(list);
      count = rows.length; ids = names;
      if (count > capacity) size(Math.max(count, capacity * 2));
      const to = inAttr.array as Float32Array, per = new Uint32Array(GROUPS);
      rows.forEach((r, k) => {
        const o = r * FLORA_STRIDE;
        for (let m = 0; m < FLORA_STRIDE; m++) to[k * FLORA_STRIDE + m] = instances[o + m];
        const h = list[Math.round(instances[o + 3])].habit!;
        per[habits.indexOf(h) * HERB_VARIANTS + (Math.floor(Math.abs(Math.fround(instances[o + 7])) + 0.5) % HERB_VARIANTS)]++;
      });
      inAttr.needsUpdate = true;
      (shownAttr.array as Uint32Array).fill(0xffffffff);
      shownAttr.needsUpdate = true;
      const a = drawArgs.array as Uint32Array;
      let first = 0;
      for (let g = 0; g < GROUPS; g++) { for (let t = 0; t < TIERS; t++) { a[(t * GROUPS + g) * 5 + 1] = 0; a[(t * GROUPS + g) * 5 + 4] = t * count + first; } first += per[g]; }
      drawArgs.needsUpdate = true;
      cull.count = Math.max(1, count);
    },
    show(mask) {
      const to = shownAttr.array as Uint32Array;
      to.fill(mask ? 0 : 0xffffffff);
      if (mask) ids.forEach((id, k) => { if (mask[id >>> 5] & (1 << (id & 31))) to[k >>> 5] |= 1 << (k & 31); });
      shownAttr.needsUpdate = true;
    },
    passes(renderer, day, visible) {
      let any = false;
      species.forEach((sp, i) => {
        if (!sp.habit) return;
        const y = evalHerbYear(sp, day), on = visible[sp.archetype];
        yearRow[i].set(y.scale, y.leaf, sp.accentShare > 0 ? y.bloom : 0, y.fruit);
        tellRow[i].set(FOREST_RED.has(sp.habit) ? -y.autumn : y.autumn, on ? 1 : 0, sp.maxRange, sp.habit && WOODY_HABITS.has(sp.habit) ? 4.5 : 2.5);
        any ||= on;
      });
      uYear.needsUpdate = true; uTell.needsUpdate = true;
      object.visible = any && count > 0;
      toCard.sweep(renderer);
      if (object.visible) warnOfLostDraws(renderer, drawArgs.array);
      return object.visible ? [reset, cull] : [];
    },
    dispose() {
      if (gone) return;
      gone = true;
      toCard.clear();
      atlas.release();
      reset.dispose(); cull.dispose(); material.dispose(); letGoOfNodes(material);
      inAttr.dispose(); shownAttr.dispose(); outAttr.dispose(); drawArgs.dispose();
      geometry.dispose();
    },
  };
}
