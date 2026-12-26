// The trees of the jungle, in plain numbers: read by the page and by the tool that grows them (tools/cook-grove.mjs
// --place jungle). The library has no trees of the rain forest yet, so these stand in for them by what they are like: a
// magnolia's thick shining leaves for the canopy, a smooth pale bole for the giants over it, and palms.

import type { Shape } from "../grove/layout.ts";

export const SPECIES = ["Southern magnolia", "Eucalyptus", "Queen palm", "Sweet chestnut"] as const;
const [MAGNOLIA, GIANT, PALM, LONGLEAF] = [0, 1, 2, 3];
/** Leaf colours set by eye against the light of this place. */
export const LEAVES: Readonly<Record<string, string>> = { "Southern magnolia": "#3b5530", Eucalyptus: "#566b3f", "Sweet chestnut": "#516b36", "Queen palm": "#56743a" };
export const SCANS = {} as const;

/** Not drawn all the way to the ideal of their kind: in a wood that fights for light no crown is round. */
export const SHAPES: readonly Shape[] = [
  { id: "giant", species: GIANT, height: 36, crownRadius: 10, crownBase: 20, trunkRadius: 0.85, seed: 7, ideal: 0.45 },
  { id: "giantLean", species: GIANT, height: 31, crownRadius: 7.5, crownBase: 18, trunkRadius: 0.6, seed: 18, ideal: 0.3 },
  { id: "canopyWide", species: MAGNOLIA, height: 23, crownRadius: 9, crownBase: 8, trunkRadius: 0.62, seed: 5, ideal: 0.2 },
  { id: "canopyTall", species: MAGNOLIA, height: 27, crownRadius: 7, crownBase: 12, trunkRadius: 0.46, seed: 12, ideal: 0.15 },
  { id: "longleafWide", species: LONGLEAF, height: 21, crownRadius: 9, crownBase: 7, trunkRadius: 0.7, seed: 9, ideal: 0.2 },
  { id: "longleafTall", species: LONGLEAF, height: 25, crownRadius: 7, crownBase: 11, trunkRadius: 0.42, seed: 22, ideal: 0.15 },
  { id: "palmTall", species: PALM, height: 17, crownRadius: 3.8, crownBase: 13.4, trunkRadius: 0.17, seed: 3 },
  { id: "palm", species: PALM, height: 11, crownRadius: 3.6, crownBase: 7.6, trunkRadius: 0.16, seed: 14 },
  { id: "edge", species: MAGNOLIA, height: 13, crownRadius: 5, crownBase: 1.8, trunkRadius: 0.2, seed: 41, ideal: 0, nodes: 1000 },
  { id: "edgeLong", species: LONGLEAF, height: 11.5, crownRadius: 4.4, crownBase: 1.6, trunkRadius: 0.16, seed: 44, ideal: 0, nodes: 900 },
  { id: "magnoliaYoung", species: MAGNOLIA, height: 7.5, crownRadius: 2.4, crownBase: 1.2, trunkRadius: 0.08, seed: 27, ideal: 0, nodes: 480 },
  { id: "longleafYoung", species: LONGLEAF, height: 6, crownRadius: 2.2, crownBase: 0.9, trunkRadius: 0.07, seed: 31, ideal: 0, nodes: 420 },
];
