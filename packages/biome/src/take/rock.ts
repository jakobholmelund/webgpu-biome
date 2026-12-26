// A scanned rock or log to take away as a `.glb`, as mossy as it is wanted.

import { type PlainRockOptions, type PlainRockSource, type ScannedAsset, plainRock } from "webgpu-rocks/scanned";
import { type Taken, encodePicture, takenOf } from "./taken.ts";

export interface RockGlbOptions extends PlainRockOptions {
  /** Its name in the file (its own). */
  name?: string;
  /** Its mesh and pictures; left out they are fetched, which needs a browser. */
  source?: PlainRockSource;
}

/** One of `webgpu-rocks/scanned`'s things at four levels of detail, its grain, moss and lichen baked into its own pictures. */
export async function rockGlb(asset: ScannedAsset, { name = asset.name, source, ...options }: RockGlbOptions = {}): Promise<Taken> {
  const rock = await plainRock(asset, options, source);
  const pictures = await Promise.all([encodePicture(`${name}_color`, rock.color, "color"), encodePicture(`${name}_normal`, rock.normal, "data"), encodePicture(`${name}_occlusion_roughness`, rock.surface, "data")]);
  return takenOf(
    { name, pictures, extras: { credit: rock.credit }, materials: [{ name, baseColor: 0, normal: 1, occlusionRoughness: 2 }] },
    rock.levels.map((l, i) => ({ name: `${name}_LOD${i}`, primitives: [{ material: 0, position: l.position, normal: l.normal, tangent: l.tangent, uv: l.uv, index: l.index }] })),
    [0.5, 0.2, 0.06, 0.004],
  );
}
