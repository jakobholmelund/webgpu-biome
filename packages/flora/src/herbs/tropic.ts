// The tropics: how the plants of rainforest floors, and warm gardens grow (see ../herbs.ts for the way it is done, ../herbPen.ts for what
// they are drawn with). Their pictures are laid out in packages/biome/tools/scans/herbs/tropic.mjs.

import type { Grower } from "../herbPen.ts";
import type { TROPIC_HABITS } from "./tropicSpecies.ts";

export const TROPIC_GROWERS: Record<keyof typeof TROPIC_HABITS, Grower> = {
};
