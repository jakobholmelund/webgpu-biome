// `webgpu-biome/take`: plants and scanned rocks as `.glb` files, for any program there is.
// Kept apart from `webgpu-biome` itself, so that a build which takes nothing away does not hold every scanned rock's
// mesh and pictures. (Trees leave by `webgpu-trees`' `exportTreeGlb`, grounds by `groundGlb` of the ground maker.)

export { type PlantGlbOptions, plantGlb } from "./plant.ts";
export { type RockGlbOptions, rockGlb } from "./rock.ts";
export type { Taken } from "./taken.ts";
export type { FloraSpecies, HerbSheetPixels, PlainPlantOptions } from "webgpu-flora";
export type { PlainRockOptions, PlainRockSource, ScannedAsset } from "webgpu-rocks/scanned";
export type { GlbNode, GlbPicture, GlbScene } from "webgpu-trees";
