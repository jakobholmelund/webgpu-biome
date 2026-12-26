// A plant to take away as a `.glb`, for any program there is.

import { type FloraSpecies, type HerbSheetPixels, type PlainPlantOptions, plainPlant, plainPlantPictures } from "webgpu-flora";
import { holdCover } from "webgpu-trees";
import { type Picture, type Taken, encodePicture, takenOf } from "./taken.ts";

/** Where its leaves are cut out of their picture's alpha. */
const CUT = 0.4;

export interface PlantGlbOptions extends PlainPlantOptions {
  /** Its name in the file (its species' id). */
  name?: string;
  /** Where its photographs come from; left out they are fetched, which needs a browser. */
  read?: (sheet: string) => Promise<HerbSheetPixels>;
}

/**
 * One of the plants that can be taken away (`PLAIN_FLORA_SPECIES`) at three levels of detail, as it stands on a day of the
 * year: one material, one set of pictures, its stems solid, each leaf's tone and shade in its vertex colours, and the four
 * numbers for a wind that `webgpu-trees`' files have (docs/EXPORT.md there).
 */
export async function plantGlb(species: FloraSpecies, { name = species.id, read, ...options }: PlantGlbOptions = {}): Promise<Taken> {
  const plant = plainPlant(species, options), { color, normal, surface } = await plainPlantPictures(plant, read);
  const pictures = await Promise.all([encodePicture(`${name}_color`, holdCover(color, CUT) as Picture, "cutout"), encodePicture(`${name}_normal`, normal, "data"), encodePicture(`${name}_occlusion_roughness`, surface, "data")]);
  return takenOf(
    { name, pictures, extras: { species: species.id, day: plant.day }, materials: [{ name, baseColor: 0, normal: 1, occlusionRoughness: 2, alphaCutoff: CUT, doubleSided: options.bothSides === false, through: { share: 0.32, tint: [1, 1, 0.5] } }] },
    plant.levels.map((l, i) => ({ name: `${name}_LOD${i}`, primitives: [{ material: 0, position: l.position, normal: l.normal, uv: l.uv, color: l.color, uv1: l.sway, uv2: l.flutter, index: l.index }] })),
    [0.3, 0.08, 0.004],
  );
}
