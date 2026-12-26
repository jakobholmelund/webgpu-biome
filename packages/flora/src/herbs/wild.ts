// Wild flowers: how the plants of meadows, mountains, coasts and wet ground grow (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/wild.mjs.

import type { Grower } from "../herbPen.ts";
import type { WILD_HABITS } from "./wildSpecies.ts";

export const WILD_GROWERS: Record<keyof typeof WILD_HABITS, Grower> = {
};
