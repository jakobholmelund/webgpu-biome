// Where the pictures of a recipe's things are: leaves from the trees' own sheets, stones' faces from the rocks', the rest
// biome's (assets/ground/bits: moss, cones, nuts, bark, shells, twigs, seaweed, rosettes).

import { ROCK_SCAN_IDS, rockPictureUrl } from "webgpu-rocks";
import { leafPictureUrl, leafSet } from "webgpu-trees";
import { picturesOf } from "./make.ts";
import type { GroundPictureUrls } from "./pictures.ts";
import type { GroundRecipe } from "./recipe.ts";

const BITS: Readonly<Record<string, URL>> = {
  bark: new URL("../assets/ground/bits/bark.avif", import.meta.url),
  cones: new URL("../assets/ground/bits/cones.avif", import.meta.url),
  dead: new URL("../assets/ground/leaves.avif", import.meta.url),
  "moss-feather": new URL("../assets/ground/bits/moss-feather.avif", import.meta.url),
  "moss-star": new URL("../assets/ground/bits/moss-star.avif", import.meta.url),
  nuts: new URL("../assets/ground/bits/nuts.avif", import.meta.url),
  rosettes: new URL("../assets/ground/bits/rosettes.avif", import.meta.url),
  seaweed: new URL("../assets/ground/bits/seaweed.avif", import.meta.url),
  shells: new URL("../assets/ground/bits/shells.avif", import.meta.url),
  tropic: new URL("../assets/ground/bits/tropic.avif", import.meta.url),
  twigs: new URL("../assets/ground/bits/twigs.avif", import.meta.url),
};
/** The sheets a `bits` fall can be `of`. */
export const GROUND_BITS = ["bark", "cones", "nuts", "rosettes", "seaweed", "shells", "twigs"] as const;

/** Where the pictures a recipe asks for are. `own`: a host's, by names of its own or in place of these. */
export function pictureUrls(recipe: GroundRecipe, own: GroundPictureUrls = {}): GroundPictureUrls {
  const want = picturesOf(recipe), none = (what: string, id: string): never => { throw new Error(`ground: no ${what} picture is called ${id}`); };
  const each = <T>(ids: readonly string[], one: (id: string) => T): Record<string, T> => Object.fromEntries(ids.map((id) => [id, one(id)]));
  return {
    leaves: each(want.leaves, (id) => own.leaves?.[id] ?? (id === "tropic" ? { color: BITS.tropic.href } : leafSet(id) ? { color: leafPictureUrl(id, "albedo"), relief: leafPictureUrl(id, "normal") } : none("leaf", id))),
    bits: each(want.bits, (id) => own.bits?.[id] ?? BITS[id]?.href ?? none("bits", id)),
    rocks: each(want.rocks, (id) => { const ready = ROCK_SCAN_IDS.find((r) => r === id); return own.rocks?.[id] ?? (ready ? rockPictureUrl(ready, "albedo") : none("rock", id)); }),
  };
}
