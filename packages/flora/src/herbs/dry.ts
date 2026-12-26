// Dry lands: how the plants of deserts, steppes and the Mediterranean grow (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/dry.mjs.

import type { Grower } from "../herbPen.ts";
import type { DRY_HABITS } from "./drySpecies.ts";

export const DRY_GROWERS: Record<keyof typeof DRY_HABITS, Grower> = {
};
