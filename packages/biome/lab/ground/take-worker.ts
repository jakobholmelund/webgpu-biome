// Packs a ground to take home, off the page: its maps in a .zip with its recipe, or a slab of it as a .glb.

import { TERMS } from "../links.ts";
import { BIOME } from "../made-with.ts";
import { type GroundRecipe, type GroundScan, groundGlb, groundMaps, zipOf } from "../../src/index.ts";

export interface TakeOrder { scan: GroundScan; recipe: GroundRecipe | null; seed: number; name: string; as: "zip" | "glb" }

const cm = (m: number) => `${(m * 100).toFixed(1)} cm`;
addEventListener("message", async ({ data: { scan, recipe, seed, name, as } }: MessageEvent<TakeOrder>) => {
  try {
    let bytes: Uint8Array;
    if (as === "glb") bytes = await groundGlb(scan, { name });
    else {
      const text = new TextEncoder(), read = [
        `${recipe?.name ?? "A ground from a photograph"}`, "",
        `It is ${scan.size} m wide and tiles both ways. White in the height map (16 bits) lies ${cm(scan.depth)} over black.`,
        "The normal map has y up the picture, as Blender, Unity, Godot and three.js want it. In Unreal, flip its green channel.",
        "The colour is sRGB and has no light in it. The other maps are plain numbers: set them to non-colour or linear.",
        "", ...(recipe ? [`Made in the Biome Graphics ground maker with ${BIOME}, from recipe.json and seed ${seed}. Change the recipe and make another. Another version may lay the same seed otherwise.`, "", TERMS] : [`Made in the Biome Graphics ground maker with ${BIOME}.`]), "",
      ].join("\n");
      bytes = zipOf([...(await groundMaps(scan, name)), { name: "README.txt", bytes: text.encode(read) }, ...(recipe ? [{ name: "recipe.json", bytes: text.encode(JSON.stringify(recipe, null, 2)) }] : [])]);
    }
    postMessage({ bytes }, { transfer: [bytes.buffer as ArrayBuffer] });
  } catch (e) { postMessage({ why: e instanceof Error ? e.message : String(e) }); }
});
