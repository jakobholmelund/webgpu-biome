// Ways to draw the grass for a kind of machine (`GRASS_PRESETS`, `applyPreset`): what each sets of
// `grass.look` and `grass.transitions`. Plain numbers; a host may start from one and change any of it.

import type { GrassTransitions } from "./transitions.ts";
import { resolveTransitions } from "./transitions.ts";

/** What a preset sets: some of `grass.look` and some of `grass.transitions`, the rest left as it is. */
export interface GrassPreset {
  look: { amount?: number; leafShadows?: boolean };
  transitions: Partial<GrassTransitions>;
}

/**
 * - `desktop`: every plant drawn, leaf shadows, and the ground's pile marched (`groundMarch` 24) with its
 *   own shadows (`groundShadow`): the grass as it looks best.
 * - `phone`: half the plants (`look.amount` 0.5: those left broader), no leaf shadows, the fine leaves to
 *   0.8 of their reach, and the ground's pile marched (`groundMarch` 16, no shadows of its own), so the
 *   ground between the plants stands as leaves where they are left out. About a third of the desktop's
 *   time near the eye (M3 Max, rough, crouched: 3.4 ms against 10), less saved further off, where the
 *   leaves cost less to begin with; as bright as the desktop's within a few percent, standing, crouched or
 *   looking down (crouched in a sparse tall stand, fescue in seed, a tenth darker). (A third of the plants is cheaper again, but its broader plants cover under half of what
 *   the whole stand does seen crouched, and the field reads darker and thinner.)
 */
export const GRASS_PRESETS: { readonly desktop: Readonly<GrassPreset>; readonly phone: Readonly<GrassPreset> } = {
  desktop: {
    look: { amount: 1, leafShadows: true },
    transitions: { reachScale: 1, groundMarch: 24, groundShadow: 1, groundGraze: 0.3 },
  },
  phone: {
    look: { amount: 0.5, leafShadows: false },
    transitions: { reachScale: 0.8, groundMarch: 16, groundShadow: 0, groundGraze: 0.3 },
  },
};

/** Set what `preset` sets on a grass (`createGrass`'s), clamped as `grass.transitions` always is; the rest is left as it is. */
export function applyPreset(
  grass: { look: { amount: number; leafShadows: boolean }; transitions: GrassTransitions },
  preset: GrassPreset,
): void {
  if (preset.look.amount !== undefined) grass.look.amount = Math.min(1, Math.max(0.05, preset.look.amount));
  if (preset.look.leafShadows !== undefined) grass.look.leafShadows = preset.look.leafShadows;
  Object.assign(grass.transitions, resolveTransitions({ ...grass.transitions, ...preset.transitions }));
}
