// How ferns are drawn: which part of which picture sheet a leaflet shows, its colour by age, plant and season, and how
// each plant stands a little differently from the next. The engine's shared material calls in here from its vertex and
// fragment code; the sheets themselves come from `fernPictures.ts`.

import * as THREE from "three/webgpu";
import { clamp, dot, float, floor, fract, length, max, mix, select, sin, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { FloraScanResolution } from "./atlas.ts";
import { FERN_BLADE_KIND, FERN_STALK_KIND } from "./ferns.ts";
import { acquireFernTextures, fernSheetsFor, makeFernStandInTextures, type FernTextures } from "./fernPictures.ts";
import { FERN_SHEET_IDS, FERN_SHEET_SIZE } from "./fernSheet.ts";
import type { FloraSpecies } from "./species.ts";

type Float = THREE.Node<"float">;
type Vec2 = THREE.Node<"vec2">;
type Vec3 = THREE.Node<"vec3">;
type Vec4 = THREE.Node<"vec4">;

const chance = (a: Float, b: Float): Float => fract(sin(a.mul(12.9898).add(b.mul(78.233))).mul(43758.5453)) as Float;

/**
 * How one plant's frond (`chain`) stands apart from the plant's template: `xy` a bend over its length (rad), `z` how
 * tall the plant is for its width, `w` 0 where the frond is missing (never the first).
 */
export function fernPosture(chain: Float, seed: Float): Vec4 {
  const s = seed.mul(61.7), own = vec2(chance(chain.add(1.3), s), chance(chain.add(7.9), s)).sub(0.5), lean = vec2(chance(float(3.1), s), chance(float(5.7), s)).sub(0.5);
  const gone = chance(chain.add(17.1), s).lessThan(0.12).and(chain.greaterThan(0.5));
  return vec4(own.mul(0.42).add(lean.mul(0.34)), chance(float(11.3), s).mul(0.26).add(0.87), select(gone, float(0), float(1))) as unknown as Vec4;
}

export interface FernLeaf { albedo: Vec3; alpha: Float; bump: Vec2; rough: Float; gloss: Float; through: Float }

export interface FernShading {
  /** A fern vertex's picture place in the stacked sheets (other parts' `uv` pass unchanged). */
  sheetUv(uv: Vec2, kind: Float): Vec2;
  /** `dx`, `dy`: screen derivatives of `uv`, taken before any branch. */
  shade(p: { kind: Float; uv: Vec2; dx: Vec2; dy: Vec2; cohort: Float; ones: Float; seed: Float; autumn: Float; fol: Vec3; height: Float; on: Float }): FernLeaf;
  /** True when the new species need other sheets than are held. */
  setSpecies(species: readonly FloraSpecies[]): boolean;
  load(res: FloraScanResolution | false): Promise<boolean>;
  forgetNodes(): void;
  dispose(): void;
}

/** Blade traits by sheet: roughness, gloss, light let through (times what the picture says). */
const TRAITS: Record<string, readonly [number, number, number]> = { lady: [0.6, 0.06, 1], bracken: [0.56, 0.1, 0.92], sword: [0.4, 0.26, 0.85], royal: [0.55, 0.08, 1], hart: [0.36, 0.3, 0.9] };

export function makeFernShading(species: readonly FloraSpecies[]): FernShading {
  let sheets = fernSheetsFor(species), standIn: FernTextures | null = makeFernStandInTextures(sheets), lease: { textures: FernTextures; release(): void } | null = null, asked = 0, gone = false;
  let shown = standIn;
  // Each sheet's place in the stack, and one over how many are stacked.
  const uPlace = uniform(new THREE.Vector4()), uStack = uniform(new THREE.Vector2(0, 1)), uSize = uniform(256);
  const place = () => {
    const at = FERN_SHEET_IDS.map((id) => Math.max(0, sheets.indexOf(id)));
    uPlace.value.set(at[0], at[1], at[2], at[3]);
    uStack.value.set(at[4], 1 / Math.max(1, sheets.length));
  };
  place();
  const albedoNodes: ReturnType<typeof texture>[] = [], reliefNodes: ReturnType<typeof texture>[] = [];
  const show = (t: FernTextures, size: number) => { shown = t; uSize.value = size; for (const n of albedoNodes) n.value = t.albedo; for (const n of reliefNodes) n.value = t.relief; };
  const dropStandIn = () => { standIn?.albedo.dispose(); standIn?.relief.dispose(); standIn = null; };
  const pick = (kind: Float, a: readonly number[]): Float => {
    const k = kind.sub(FERN_BLADE_KIND);
    return select(k.lessThan(0.5), float(a[0]), select(k.lessThan(1.5), float(a[1]), select(k.lessThan(2.5), float(a[2]), select(k.lessThan(3.5), float(a[3]), float(a[4]))))) as unknown as Float;
  };

  return {
    sheetUv(uv, kind) {
      const k = kind.sub(FERN_BLADE_KIND), at = select(k.lessThan(0.5), uPlace.x, select(k.lessThan(1.5), uPlace.y, select(k.lessThan(2.5), uPlace.z, select(k.lessThan(3.5), uPlace.w, uStack.x))));
      const isBlade = kind.greaterThan(FERN_BLADE_KIND - 0.5).and(kind.lessThan(FERN_STALK_KIND - 0.5));
      return select(isBlade, vec2(uv.x, uv.y.add(at).mul(uStack.y)), uv) as unknown as Vec2;
    },
    shade({ kind, uv, dx, dy, cohort, ones, seed, autumn, fol, height, on }) {
      const isStalk = kind.greaterThan(FERN_STALK_KIND - 0.5), frond = floor(ones.add(0.001)), luck = clamp(fract(ones.add(0.001)).div(0.9), float(0), float(1));
      const own = chance(frond.add(2.3), seed.mul(61.7)), plant = fract(seed.mul(7.31)), old = cohort.greaterThan(1.5), young = cohort.greaterThan(0.5).and(cohort.lessThan(1.5));
      // Autumn comes to one frond before another and to a frond's leaflets one by one: green, gold, then the withered picture.
      const turn = autumn.mul(1.5).sub(luck.mul(0.22)).sub(own.mul(0.3)), withered = old.or(turn.greaterThan(0.72)), gold = smoothstep(float(0.08), float(0.7), turn);
      const isHart = kind.greaterThan(FERN_BLADE_KIND + 3.5), aside = select(isHart, vec2(0, uStack.y.mul(0.5)), vec2(0.5, 0));
      const at = uv.add(select(withered.and(isStalk.not()), aside, vec2(0, 0)));
      const colour = texture(shown.albedo, at as unknown as Vec2), relief = texture(shown.relief, at as unknown as Vec2);
      albedoNodes.push(colour); reliefNodes.push(relief);
      const c = colour.grad(dx, dy) as unknown as Vec4, r = relief.grad(dx, dy) as unknown as Vec4;

      // Seen close, the edge of a leaflet is drawn sharp; seen small, cover is cover.
      const span = max(length(vec2(dx.x, dx.y.div(uStack.y))), length(vec2(dy.x, dy.y.div(uStack.y)))).mul(uSize);
      const crisp = clamp(float(0.9).div(max(span, float(0.05))), float(1), float(5));
      const cover = clamp(c.a.sub(0.5).mul(crisp).add(0.5), float(0), float(1));

      // The species' own colour leans on the picture's, so that a preset with another green is followed.
      const lum = (v: Vec3) => max(dot(v, vec3(0.2126, 0.7152, 0.0722)), float(0.02)) as unknown as Float;
      const hue = clamp(fol.div(lum(fol)).div(vec3(0.8, 1.15, 0.3)), vec3(0.6, 0.8, 0.5), vec3(1.6, 1.25, 1.7));
      const green = c.rgb.mul(mix(vec3(1, 1, 1), hue, 0.3)).mul(mix(float(1), clamp(lum(fol).div(0.15), float(0.7), float(1.4)), 0.35));
      const cool = mix(vec3(0.86, 0.97, 1.12), vec3(1.14, 1.03, 0.8), plant), fresh = select(young, vec3(1.3, 1.2, 0.86), vec3(1, 1, 1));
      const turned = mix(vec3(1, 1, 1), vec3(1.75, 1.12, 0.45), gold);
      const live = green.mul(cool).mul(fresh).mul(turned).mul(float(0.84).add(own.mul(0.34))).mul(float(0.93).add(luck.mul(0.14))).mul(mix(float(0.88), float(1.08), height));
      const dry = c.rgb.mul(float(0.72).add(own.mul(0.4)).add(luck.mul(0.2)));

      // Stalks: brown and scaly at the foot, green above, straw when the frond is dead.
      const scale = fract(sin(floor(uv.y.mul(90)).mul(12.9).add(floor(uv.x.mul(4)).mul(4.1))).mul(4375.5)), brown = mix(vec3(0.085, 0.045, 0.022), vec3(0.2, 0.115, 0.055), scale);
      const rib = mix(brown, fol.mul(vec3(1.35, 1.25, 1.15)).add(vec3(0.03, 0.03, 0.01)), smoothstep(float(0.05), float(0.24), uv.y.add(scale.sub(0.5).mul(0.06))));
      const stalkCol = mix(rib, vec3(0.2, 0.115, 0.05).mul(float(0.7).add(scale.mul(0.5))), select(old, float(1), gold.mul(0.85)));

      const bump = r.xy.mul(2).sub(1).mul(1.35).mul(on);
      return {
        albedo: select(isStalk, stalkCol, select(withered, dry, live)) as unknown as Vec3,
        alpha: select(isStalk, float(1), cover) as unknown as Float,
        bump: select(isStalk, vec2(0, 0), bump) as unknown as Vec2,
        rough: select(isStalk, float(0.62), select(withered, float(0.82), pick(kind, FERN_SHEET_IDS.map((id) => TRAITS[id][0])))) as unknown as Float,
        gloss: select(isStalk.or(withered), float(0.02), pick(kind, FERN_SHEET_IDS.map((id) => TRAITS[id][1]))) as unknown as Float,
        through: select(isStalk, float(0.02), r.z.mul(select(withered, float(0.55), pick(kind, FERN_SHEET_IDS.map((id) => TRAITS[id][2])))).add(0.002)) as unknown as Float,
      };
    },
    setSpecies(next) {
      const want = fernSheetsFor(next);
      if (want.join() === sheets.join()) return false;
      sheets = want;
      place();
      const was = standIn;
      standIn = makeFernStandInTextures(sheets);
      show(standIn, 256);
      was?.albedo.dispose(); was?.relief.dispose();
      lease?.release();
      lease = null;
      return true;
    },
    async load(res) {
      const mine = ++asked;
      if (res === false || !sheets.length) return false;
      const got = await acquireFernTextures(res, sheets);
      if (!got) return false;
      if (gone || mine !== asked) { got.release(); return false; }
      const was = lease;
      lease = got;
      show(got.textures, res === "half" ? FERN_SHEET_SIZE / 2 : FERN_SHEET_SIZE);
      was?.release();
      dropStandIn();
      return true;
    },
    forgetNodes() { albedoNodes.length = 0; reliefNodes.length = 0; },
    dispose() { gone = true; dropStandIn(); lease?.release(); lease = null; },
  };
}
