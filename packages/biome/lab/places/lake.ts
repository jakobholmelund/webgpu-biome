// A lake in the mountains, one evening in June: lupins down to a shore of pebbles, turquoise water, and the light going up
// the snow on the other side.

import * as THREE from "three/webgpu";
import { float, max, mix, smoothstep, texture, vec2, vec3 } from "three/tsl";
import { FLORA_SPECIES, type FloraSiteSample, type FloraSpecies } from "webgpu-flora";
import { GRASSES, MORE_PLANTS, NO_GRASS, cloneSpecies } from "webgpu-grass";
import { SCANNED, SCANNED_COAST, type ScannedAsset, type ScannedPlacement, dice, scannedGroup, strewScanned } from "webgpu-rocks/scanned";
import { ALL_SPECIES } from "webgpu-trees";
import { GROUND_RECIPES, type GroundRecipe } from "../../src/index.ts";
import { LEAVES, type Placed, SCANS, SHAPES, SPECIES } from "../grove/layout.ts";
import type { Place } from "./index.ts";
import { type PlaceOf, makePlace } from "./make.ts";
import { createRange, raiseRange } from "./mountains.ts";

const SIDE = 384, FAR = 440;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x: number, z: number, cx: number, cz: number, rx: number, rz: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2);

const nearShore = (x: number) => -14 + 6 * Math.sin(x * 0.034 + 0.5) + 2.6 * Math.sin(x * 0.093 - 0.8) + 0.7 * Math.sin(x * 0.31) - 430 * (Math.max(0, Math.abs(x) - 150) / 520) ** 2;
const farShore = (x: number) => -470 + 28 * Math.sin(x * 0.0061 + 1) + 12 * Math.sin(x * 0.021);
/** Metres in from the water's edge: positive on land. */
export const inland = (x: number, z: number) => Math.max(z - nearShore(x), farShore(x) - z);

/** The land near by. */
export function heightAt(x: number, z: number): number {
  const d = inland(x, z);
  if (d < 0) return -0.082 * Math.min(-d, 8) - 6 * smooth(8, 40, -d) + 0.04 * Math.sin(x * 0.7 + z * 0.4) * smooth(0, 2, -d);
  const roll = (0.55 * Math.sin(x * 0.061 + 0.6) * Math.sin(z * 0.068 - 0.3) + 0.22 * Math.sin(x * 0.17 + z * 0.11) + 0.07 * Math.sin(z * 0.43 - x * 0.31)) * smooth(9, 26, d);
  const hills = 4.6 * bump(x, z, -52, 26, 21, 18) + 3.4 * bump(x, z, 70, 24, 28, 20) + 15 * smooth(58, 190, d) + 24 * smooth(190, 420, d);
  return 0.072 * Math.min(d, 8) + 0.8 * smooth(6, 10.5, d + 0.7 * Math.sin(x * 0.19) + 0.4 * Math.sin(x * 0.53)) + 0.016 * Math.max(0, d - 9) + roll + hills * smooth(9, 24, d);
}

const PATH: readonly (readonly [number, number])[] = [[-150, 44], [-104, 22], [-72, 8], [-40, 6], [-14, 1.5], [10, 5.5], [36, 7], [66, -1], [104, 6], [150, 20]];
function pathAt(x: number, z: number): number {
  let d = Infinity;
  for (let i = 1; i < PATH.length; i++) {
    const [ax, az] = PATH[i - 1], [bx, bz] = PATH[i], u = bx - ax, v = bz - az, t = clamp01(((x - ax) * u + (z - az) * v) / (u * u + v * v));
    d = Math.min(d, Math.hypot(x - ax - u * t, z - az - v * t));
  }
  return 0.55 + 0.16 * Math.sin(x * 0.9 + z * 0.6) - d;
}

// ---- Trees: the grove's own spruces and pines ----
function plant(landAt: (x: number, z: number) => number): Placed[] {
  const out: Placed[] = [], roll = dice(4711), shape = (id: string) => SHAPES.findIndex((s) => s.id === id);
  const put = (x: number, z: number, id: string, scale: number) => out.push({ x, z, y: landAt(x, z) - 0.05, shape: shape(id), scale, yaw: roll() * Math.PI * 2 });
  const free = (x: number, z: number, r: number) => !out.some((t) => Math.hypot(t.x - x, t.z - z) < r);
  for (const [x, z, id, s] of [[-54, 22, "pineTall", 0.95], [-61, 29, "pineWide", 0.9], [-48, 33, "pineLow", 0.95], [-66, 18, "spruceTall", 0.8], [-44, 25, "spruceYoung", 0.8], [58, 20, "spruceTall", 0.92], [66, 14, "spruceTall", 1.06], [72, 23, "pineTall", 1], [63, 28, "spruceTall", 0.84], [80, 17, "spruceTall", 0.98], [53, 26, "spruceYoung", 1], [76, 31, "birchSlim", 1], [49, 21, "spruceYoung", 0.6]] as const) put(x, z, id, s);
  // The wood behind the meadow, and round both ends of it.
  for (let tries = 0; tries < 9000 && out.length < 430; tries++) {
    const x = (roll() - 0.5) * 372, z = -60 + roll() * 246, d = inland(x, z), edge = Math.max(smooth(66, 112, d), smooth(96, 150, Math.abs(x)) * smooth(16, 40, d));
    if (roll() > edge || pathAt(x, z) > -3) continue;
    const young = roll() < 0.24, id = young ? "spruceYoung" : (["spruceTall", "spruceTall", "spruceTall", "pineTall", "pineLow", "birchTall"] as const)[Math.floor(roll() * 6)];
    if (free(x, z, young ? 2 : 4.2)) put(x, z, id, (young ? 0.6 : 0.78) + 0.42 * roll());
  }
  // Across the water: the lowest rows of the mountains' wood, which are near enough to be trees.
  const here = out.length;
  for (let tries = 0; tries < 16000 && out.length < here + 1500; tries++) {
    const x = (roll() - 0.5) * 1150, z = farShore(x) - 5 - 150 * roll() ** 1.7, y = landAt(x, z);
    if (y < 1 || Math.hypot(x, z) > 860 || Math.hypot(landAt(x + 4, z) - landAt(x - 4, z), landAt(x, z + 4) - landAt(x, z - 4)) / 8 > 0.95) continue;
    if (roll() < 0.72 * smooth(-0.1, 0.5, Math.sin(x * 0.017 + 2) * Math.sin(z * 0.026 + x * 0.006))) continue;
    put(x, z, roll() < 0.8 ? "spruceTall" : "pineTall", 0.72 + 0.5 * roll());
  }
  return out;
}

// ---- Rock ----
const COAST = SCANNED_COAST as Readonly<Record<string, ScannedAsset>>, has = (...names: string[]) => names.map((n) => COAST[n]).filter((a) => a !== undefined);
const GREY = [SCANNED.boulderErratic, SCANNED.boulderRugged, SCANNED.stoneAngular, SCANNED.stoneRound, ...has("limestoneBoulder", "graniteTor")], FLAT = [SCANNED.stoneSlab, SCANNED.outcropSlabs, ...has("limestonePavement")];
const SMALL = [SCANNED.stoneRound, SCANNED.stoneAngular, ...has("limestoneRubble")], PEBBLES = [SCANNED.cobbles, SCANNED.pebbles, ...has("beachStones", "beachCobbles")], STACKS = has("limestoneStack", "slateStack", "graniteTor");
const ASSETS = [...new Set([...GREY, ...FLAT, ...SMALL, ...PEBBLES, ...STACKS])];

function layStones(site: { nearTrunk(x: number, z: number, r: number): boolean }): ScannedPlacement[] {
  const all: ScannedPlacement[] = [], area = { x0: -150, z0: -34, width: 300, depth: 130 }, pick = <T,>(of: readonly T[], roll: () => number) => of[Math.floor(roll() * of.length)];
  const clear = (x: number, z: number, r: number) => pathAt(x, z) < -r && !site.nearTrunk(x, z, r);
  // Two heads of rock run out into the water, one on either hand.
  all.push(...strewScanned({ ...area, spacing: 3.4, seed: 5, at: (x, z, roll) => {
    const head = Math.max(bump(x, z, -38, nearShore(-38) - 1, 11, 9), bump(x, z, 43, nearShore(43) - 2, 9, 8));
    if (head < 0.3 || inland(x, z) < -7 || roll() > 0.35 + 0.65 * head) return null;
    const main = STACKS.length && head > 0.6 && roll() < 0.3 ? pick(STACKS, roll) : roll() < 0.3 ? pick(FLAT, roll) : pick(GREY, roll);
    return scannedGroup({ x, z, main, scale: 0.7 + 1.5 * head * roll(), moss: 0.4, beside: SMALL, crumbs: PEBBLES, count: [1 + Math.floor(roll() * 3), 2], roll });
  } }));
  // Along the edge of the water, some in it.
  all.push(...strewScanned({ ...area, spacing: 5.5, seed: 9, at: (x, z, roll) => {
    const d = inland(x, z);
    if (d < -5 || d > 8 || roll() > 0.4) return null;
    return scannedGroup({ x, z, main: pick(GREY, roll), scale: 0.25 + 0.95 * roll() ** 2.2, moss: 0.2, beside: SMALL, crumbs: PEBBLES, count: [Math.floor(roll() * 3), 1 + Math.floor(roll() * 3)], roll });
  } }));
  all.push(...strewScanned({ ...area, spacing: 1.9, seed: 12, at: (x, z, roll) => { const d = inland(x, z); return d > -2.4 && d < 6.5 && roll() < 0.5 ? { x, z, asset: pick(PEBBLES, roll), scale: 0.7 + 0.7 * roll(), seed: roll(), moss: 0 } : null; } }));
  // In the meadow a boulder that the ice once left, here and there.
  all.push(...strewScanned({ ...area, spacing: 14, seed: 17, at: (x, z, roll) => (inland(x, z) > 11 && roll() < 0.5 && clear(x, z, 1.6) ? scannedGroup({ x, z, main: pick(GREY, roll), scale: 0.4 + 1.1 * roll() ** 1.5, moss: 0.8, beside: SMALL, count: [Math.floor(roll() * 3), 0], roll }) : null) }));
  return all;
}

// ---- Plants ----
const F = FLORA_SPECIES as Readonly<Record<string, FloraSpecies>>;
const PLANTS = ["lupin", "lupinPink", "lupinWhite", "yarrow", "oxeyeDaisy", "poppy", "cornflower", "goldenrod", "fireweed", "gentian", "edelweiss", "marshMarigold", "horsetail", "giantHorsetail", "yellowFlag", "meadowsweet", "cottonGrassTussock", "ladyFern", "bilberry", "redCampion"].map((id) => F[id]);
const row = (id: string) => { const i = PLANTS.findIndex((s) => s.id === id); if (i < 0) throw new Error(`no plant "${id}"`); return i; };
const patch = (x: number, z: number, k: number, size = 1) => clamp01(0.5 + 1.1 * Math.sin((x * 0.13 + k * 2.1) / size + 1.4 * Math.sin((z * 0.1 + k) / size)) * Math.sin((z * 0.15 - k * 1.3) / size + 1.2 * Math.sin((x * 0.08 - k) / size)));
/** Where lupins stand (0..1): in broad drifts from the pebbles up over the bank, and none on the path. */
const lupins = (x: number, z: number) => {
  const d = inland(x, z);
  return smooth(2.2, 5.5, d) * (1 - 0.86 * smooth(24, 46, d)) * smooth(0.18, 0.55, patch(x, z, 2.2, 1.5)) * smooth(-0.25, -0.8, pathAt(x, z));
};

const grasses = () => {
  const sown = cloneSpecies([GRASSES.rough, GRASSES.hayMeadow, GRASSES.fescueInSeed, MORE_PLANTS.rush]);
  Object.assign(sown[0], { color: "#66803f", variation: 0.3, height: 0.11, dry: 0.1, blooms: [{ flower: "daisy", perM2: 18, cover: 0.24, site: 0, where: "drifts" }, { flower: "clover", perM2: 12, cover: 0.2, site: 0, where: "drifts" }, { flower: "selfheal", perM2: 9, cover: 0.14, site: 0, where: "drifts" }] });
  Object.assign(sown[1], { color: "#6a8a42", height: 0.32, heightSpread: 0.75, variation: 0.34, dry: 0.1, seedShare: 0.1, patchKind: "blotches", patch: 0.34, patchSize: 5, patchSite: -0.3, patchTint: [0.78, 0.88, 0.8], patchTall: 1.25, mosaic: 0.22, mosaicSize: 2.6, blooms: [
    { flower: "buttercup", perM2: 24, cover: 0.36, site: -0.3, where: "drifts" }, { flower: "redClover", perM2: 13, cover: 0.2, site: 0, where: "drifts" }, { flower: "oxeye", perM2: 15, cover: 0.24, site: 0.1, where: "drifts" }] });
  Object.assign(sown[2], { color: "#949c62", density: 0.95, height: 0.26, clump: 0.8, seedShare: 0.28, variation: 0.3 });
  for (const s of sown) s.edgeBlend = 1.1;
  return sown;
};

const mild = (r: GroundRecipe, tone: string, tone2: string): GroundRecipe => ({ ...r, bed: { ...r.bed, tone, tone2 } });

function lakeLand(landAt: (x: number, z: number) => number, skyline: PlaceOf["skyline"], stand: readonly Placed[]): PlaceOf {
  return {
    side: SIDE, cell: 0.75, far: FAR, heightAt: landAt, pathAt,
    marksAt: (x, z, site) => { const d = inland(x, z); return [smooth(9.6, 6, d + 1.6 * (patch(x, z, 5, 0.6) - 0.5)), Math.max(site.halo(x, z), 0), smooth(1.6, 0.4, d)]; },
    grounds: [{ recipe: GROUND_RECIPES.shingle, seed: 4 }, { recipe: GROUND_RECIPES.riverBed, seed: 2 }, { recipe: GROUND_RECIPES.meadowThatch, seed: 6 }, { recipe: mild(GROUND_RECIPES.gravel, "#7a7060", "#8b8070"), seed: 3 }, { recipe: GROUND_RECIPES.spruceFloor, seed: 5 }],
    lies: ({ field, marks, wide, small, outside }) => {
      const rag = wide.r.sub(0.5).add(small.g.sub(0.5).mul(0.6)), inner = float(1).sub(outside);
      const beach = smoothstep(0.3, 0.7, marks.x.add(rag.mul(0.7))).toVar(), under = smoothstep(0.04, -0.1, field.r.add(rag.mul(0.06))).toVar(), trod = smoothstep(-0.35, 0.35, field.g.add(rag.mul(0.7))).mul(inner), wood = smoothstep(0.3, 0.75, max(field.b, outside.mul(0.85)).add(rag.mul(0.4)));
      return [beach.mul(float(1).sub(under)), under, float(1).sub(beach).mul(float(1).sub(trod)).mul(float(1).sub(wood.mul(0.85))), trod.mul(float(1).sub(beach.mul(0.6))), wood.mul(float(1).sub(beach))];
    },
    tone: ({ xz, noise }) => { const far = texture(noise, xz.div(117)); return mix(vec3(0.88, 0.9, 0.9), vec3(1.1, 1.08, 1.04), far.r) as unknown as THREE.Node<"vec3">; },
    // (Wet as high as the last small wave ran up.)
    wet: ({ field, small }) => smoothstep(0.17, 0.05, field.r.add(small.r.sub(0.5).mul(0.12))) as unknown as THREE.Node<"float">,
    stones: { assets: ASSETS, half: 150, lay: layStones, moss: 0.55, lichen: 0.85 },
    plants: {
      species: PLANTS, half: 120, most: 42000, seed: 21,
      rules: (site) => {
        const soil = (s: FloraSiteSample) => (s.height > 0.12 && pathAt(s.x, s.z) < -0.35 && !site.onRock(s.x, s.z) && !site.nearTrunk(s.x, s.z, 0.4) ? 1 : 0), open = (s: FloraSiteSample) => clamp01(1 - 2.2 * site.coverAt(s.x, s.z)) * smooth(8, 13, inland(s.x, s.z));
        const wetEdge = (s: FloraSiteSample) => { const d = inland(s.x, s.z); return smooth(-1.6, 0.2, d) * (1 - smooth(2.6, 5, d)); }, near = (s: FloraSiteSample, r: number) => 1 - smooth(r * 0.7, r, Math.hypot(s.x, s.z - 6)), verge = (s: FloraSiteSample) => smooth(-3.4, -1, pathAt(s.x, s.z));
        const hue = (s: FloraSiteSample) => patch(s.x, s.z, 8.4, 0.7);
        return [
          { speciesIndex: row("lupin"), spacing: 0.42, colonyRadius: 4, scaleRange: [0.72, 1.25], suppressesTurf: false, suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.4 + 0.6 * smooth(0.25, 0.6, hue(s))) },
          { speciesIndex: row("lupinPink"), spacing: 0.55, colonyRadius: 3, scaleRange: [0.72, 1.2], suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.12 + 0.88 * smooth(0.55, 0.2, hue(s))) },
          { speciesIndex: row("lupinWhite"), spacing: 0.8, colonyRadius: 3, scaleRange: [0.7, 1.15], suitability: (s) => soil(s) * lupins(s.x, s.z) * (0.1 + 0.5 * patch(s.x, s.z, 11, 0.6)) },
          { speciesIndex: row("oxeyeDaisy"), spacing: 0.45, colonyRadius: 3.4, scaleRange: [0.8, 1.2], suitability: (s) => soil(s) * open(s) * patch(s.x, s.z, 13) ** 2 * 0.8 * near(s, 95) * (1 - 0.7 * lupins(s.x, s.z)) },
          { speciesIndex: row("poppy"), spacing: 0.5, colonyRadius: 3, scaleRange: [0.75, 1.2], suitability: (s) => soil(s) * open(s) * patch(s.x, s.z, 4.1, 0.9) ** 3 * near(s, 80) * (1 - lupins(s.x, s.z)) },
          { speciesIndex: row("cornflower"), spacing: 0.5, colonyRadius: 3, scaleRange: [0.75, 1.15], suitability: (s) => soil(s) * open(s) * patch(s.x, s.z, 5.6, 0.9) ** 3 * near(s, 80) * (1 - lupins(s.x, s.z)) },
          { speciesIndex: row("yarrow"), spacing: 0.6, colonyRadius: 2.4, scaleRange: [0.7, 1.2], suitability: (s) => soil(s) * open(s) * (0.12 + 0.3 * verge(s)) * near(s, 80) },
          { speciesIndex: row("goldenrod"), spacing: 0.8, colonyRadius: 3, scaleRange: [0.7, 1.05], suitability: (s) => soil(s) * open(s) * patch(s.x, s.z, 9) ** 3 * 0.8 * (1 - lupins(s.x, s.z)) },
          { speciesIndex: row("fireweed"), spacing: 0.6, colonyRadius: 4, scaleRange: [0.7, 1.15], suitability: (s) => { const c = site.coverAt(s.x, s.z); return soil(s) * smooth(0.02, 0.2, c) * (1 - smooth(0.4, 0.8, c)) * patch(s.x, s.z, 6) * 1.3; } },
          { speciesIndex: row("gentian"), spacing: 0.3, colonyRadius: 1.2, scaleRange: [0.9, 1.5], suitability: (s) => soil(s) * (0.7 * site.halo(s.x, s.z) + 0.24 * verge(s)) * patch(s.x, s.z, 15) * near(s, 46) },
          { speciesIndex: row("edelweiss"), spacing: 0.34, colonyRadius: 1, scaleRange: [0.9, 1.4], suitability: (s) => soil(s) * site.halo(s.x, s.z) * (1 - patch(s.x, s.z, 15)) * 0.9 * near(s, 46) },
          { speciesIndex: row("marshMarigold"), spacing: 0.7, colonyRadius: 2, scaleRange: [0.8, 1.3], suitability: (s) => soil(s) * wetEdge(s) * patch(s.x, s.z, 17) * 0.4 },
          { speciesIndex: row("horsetail"), spacing: 0.34, colonyRadius: 2.6, scaleRange: [0.7, 1.2], suitability: (s) => soil(s) * wetEdge(s) * patch(s.x, s.z, 19, 1.4) ** 2 },
          { speciesIndex: row("yellowFlag"), spacing: 0.45, colonyRadius: 1.8, scaleRange: [0.8, 1.15], standsAt: () => 0.02, suitability: (s) => (s.height > -0.24 && s.height < 0.16 && !site.onRock(s.x, s.z) ? patch(s.x, s.z, 22, 1.6) ** 3 : 0) },
          { speciesIndex: row("meadowsweet"), spacing: 0.7, colonyRadius: 2.6, scaleRange: [0.7, 1.1], suitability: (s) => { const d = inland(s.x, s.z); return soil(s) * smooth(5, 8, d) * (1 - smooth(11, 15, d)) * patch(s.x, s.z, 24) ** 2 * (1 - lupins(s.x, s.z)); } },
          { speciesIndex: row("ladyFern"), spacing: 1.1, colonyRadius: 2.4, suitability: (s) => soil(s) * site.coverAt(s.x, s.z) * 0.6 },
          { speciesIndex: row("bilberry"), spacing: 0.7, colonyRadius: 3.4, suppressesTurf: true, suitability: (s) => soil(s) * site.coverAt(s.x, s.z) * 0.9 },
          { speciesIndex: row("redCampion"), spacing: 0.6, colonyRadius: 1.8, suitability: (s) => { const c = site.coverAt(s.x, s.z); return soil(s) * c * (1 - c) * patch(s.x, s.z, 27) * 2; } },
        ];
      },
    },
    grass: {
      species: grasses(),
      kindAt: (x, z, site) => {
        const y = heightAt(x, z), d = inland(x, z), path = pathAt(x, z), wild = Math.sin(x * 0.083 + 1.1) * Math.sin(z * 0.071 - 0.6) + 0.5 * Math.sin(x * 0.19 - z * 0.13);
        return y < 0.1 || d > 200 ? NO_GRASS : d < 6 && patch(x, z, 22, 1.6) > 0.6 ? 3 : path > -1.2 || site.coverAt(x, z) > 0.3 ? 0 : wild > 0.35 ? 2 : 1;
      },
      much: (field, marks, xz, noise) => {
        const wide = texture(noise, xz.div(11.9).add(0.37)).level(float(0)), small = texture(noise, xz.div(2.1).add(0.11)).level(float(0)), hand = texture(noise, xz.div(0.53)).level(float(0));
        const rag = wide.g.sub(0.5).mul(0.9).add(small.r.sub(0.5).mul(0.7)).add(hand.b.sub(0.5).mul(0.35));
        const light = float(1).sub(smoothstep(0.4, 0.95, field.b.add(rag.mul(0.7)))), off = float(1).sub(smoothstep(-0.7, 0.1, field.g.add(rag.mul(0.7))));
        // (It thins out into the pebbles, in tufts.)
        const shore = float(1).sub(smoothstep(0.35, 0.95, marks.x.add(rag.mul(0.75))));
        const stands = light.mul(off).mul(shore).mul(float(1).sub(field.a.mul(0.85)));
        return vec2(stands, mix(float(0.45), float(1), smoothstep(0.25, 0.95, light.mul(off).mul(shore))));
      },
    },
    trees: { pack: "grove/trees.ctrees", shapes: SHAPES, stand, options: { species: SPECIES.map((n) => { const s = ALL_SPECIES.find((q) => q.name === n)!; return LEAVES[n] ? { ...s, leafColor: LEAVES[n] } : s; }), scans: SCANS } },
    water: { x: 0, z: -240, width: 1400, depth: 500, shallow: [0.1, 0.27, 0.25], deep: [0.012, 0.1, 0.125] },
    life: { meadow: [[4, 8], [-9, 12], [14, 4], [-20, 14], [24, 13], [-2, 18], [31, 9]], edge: [] },
    air: { turbidity: 2.4, hazeDensity: 0.5, hazeScaleHeight: 130 },
    skyline,
  };
}

/** How high the mountains may stand at a place (m over the land): highest across the water, lower to the east, hills behind. */
function rise(x: number, z: number): number {
  const d = inland(x, z), a = Math.atan2(x, -(z + 180)), north = Math.exp(-((a / 1.15) ** 2)), west = Math.exp(-(((a + 1.35) / 0.7) ** 2)), south = Math.exp(-(((Math.abs(a) - Math.PI) / 1.1) ** 2));
  return (120 + 470 * north + 250 * west - 60 * south) * smooth(10, 560, d) ** 1.15;
}

export const LAKE: Place = {
  says: "A mountain lake at evening: lupins down to a pebble shore, turquoise water, snow on the mountains across it",
  where: { latitude: 45, turn: -8, beams: 0.5, mist: 0 },
  opens: { clock: 18.9, date: 168 },
  day: [4.4, 21.9],
  year: [128, 262],
  clouds: { cover: 0.46, seed: 24 },
  wind: new THREE.Vector3(0.9, 0.4, 2),
  views: [[9, 19, -12, -40, -1], [-8, 1, -60, -60, 1], [22, -3, -30, -40, 0], [-30, 16, 20, -30, -2], [40, 26, -20, 0, -4], [2, 62, 0, 0, 1]],
  heightAt,
  dry: (x, z) => inland(x, z) > -0.4 && Math.abs(x) < 128 && z < 132,
  async make(renderer, clouds, first, telling) {
    telling("Raising the mountains");
    await new Promise((r) => setTimeout(r));
    const range = raiseRange({ seed: 12, x: 0, z: -250, side: 2660, fold: 560, land: heightAt, rise });
    const landAt = (x: number, z: number) => { const r = Math.hypot(x, z); if (r < 300) return heightAt(x, z); const t = smooth(300, 420, r); return heightAt(x, z) * (1 - t) + range.at(x, z) * t; };
    const stand = plant(landAt);
    return makePlace(lakeLand(landAt, (o) => createRange(o, range, { wood: 150, snow: 265, from: FAR - 14, to: 1390 }), stand), renderer, clouds, LAKE.wind, first, telling);
  },
};
