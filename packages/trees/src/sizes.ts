// Whether a size is one a species grows to (before a tree is grown), and whether a grown tree came out at the size it
// was asked for (after). Both only tell: a tree is grown whatever they say, since a survey does hold odd trees.
// (One thing is put right as well as told of: a broadleaf's crown too thin for its depth, `leastCrownRadius`.)

import { leastCrownRadius } from "./age.ts";
import { leafReachAndBase } from "./cambium.ts";
import { buildTwigPrototypes } from "./cambium/twigs.ts";
import { type TreeSpecies } from "./species.ts";
import { type GrownTree, type TreeSize } from "./tree.ts";

/** A tree's outward size (m): what a survey measures of it. */
export type CrownSize = Pick<TreeSize, "height" | "crownRadius" | "crownBase">;

/** One measure of a size that its species does not grow to. */
export interface SizeWarning {
  measure: keyof CrownSize;
  /** What was asked for, and the least and the most its species has at the height asked for (m). */
  asked: number;
  least: number;
  most: number;
  /** The same in words, for a person. */
  says: string;
}

export interface SizeCheck {
  /** Its species grows to this size: no warnings. */
  fits: boolean;
  warnings: SizeWarning[];
  /** The size nearest to it that its species does grow to; itself, where it fits. */
  nearest: CrownSize;
}

/** One measure of a grown tree that is not what was asked for. */
export interface GrownWarning {
  measure: keyof CrownSize;
  asked: number;
  grown: number;
  says: string;
}

/** How far a grown tree may be off before it is told of: of the width asked for; and, for the other two, of its height. */
const WIDTH_OFF = 0.15;
const HEIGHT_OFF = 0.1;
const BASE_OFF = 0.1;

const NAMES: Record<keyof CrownSize, string> = { height: "height", crownRadius: "crown radius", crownBase: "crown base" };
const metres = (v: number) => `${v < 10 ? v.toFixed(1) : v.toFixed(0)} m`;

/**
 * Whether trees of `species` are documented at a size: its height against the most they grow to (`heightRange`), its
 * crown's radius and base, as shares of that height, against `crownRatio` and `baseRatio`. It costs nothing, so a host
 * can ask while a person drags a tree's size. A measure left out is not judged, and is filled in `nearest` from the
 * species' own tree. The species' own tree always fits; a species without a documented range (most shrubs) is not
 * judged by it. A broadleaf's crown is also told of where it is too thin for its depth (`leastCrownRadius`): Cambium
 * grows that tree wider. A trunk's radius is never judged: no range is kept for it.
 */
export function checkTreeSize(species: TreeSpecies, size: Partial<CrownSize>): SizeCheck {
  const given = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v);
  const height = given(size.height) && size.height > 0 ? size.height : species.height;
  const own = { crownRadius: species.crownRadius / species.height, crownBase: species.crownBase / species.height };
  const shares = {
    crownRadius: species.crownRatio ?? [0, Infinity],
    crownBase: species.baseRatio ?? [0, 0.92],
  } as const;
  const warnings: SizeWarning[] = [];
  const judge = (measure: keyof CrownSize, asked: number, least: number, most: number) => {
    // (A millimetre: a size taken from `nearest` fits.)
    if (asked >= least - 1e-3 && asked <= most + 1e-3) return;
    const under = asked < least;
    const at = measure === "height" ? "" : `, ${metres(height)} tall`;
    warnings.push({
      measure, asked, least, most,
      says: `${species.name}${at}: ${NAMES[measure]} ${metres(asked)} is ${under ? `under the least it has, ${metres(least)}` : `over the most it has, ${metres(most)}`}`,
    });
  };
  const tallest = Math.max(species.heightRange?.[1] ?? Infinity, species.height);
  if (given(size.height) && size.height > 0) judge("height", height, 0, tallest);
  const nearest: CrownSize = { height: Math.min(height, tallest), crownRadius: 0, crownBase: 0 };
  for (const measure of ["crownBase", "crownRadius"] as const) {
    const least = Math.min(shares[measure][0], own[measure]);
    const most = Math.max(shares[measure][1], own[measure]);
    const asked = size[measure];
    // (Under it Cambium does not go: it grows the tree this wide.)
    const deep = (h: number, base: number) => (measure === "crownRadius" ? leastCrownRadius(species, h, base) : 0);
    const under = Math.max(least * height, deep(height, given(size.crownBase) ? size.crownBase : own.crownBase * height));
    if (given(asked)) judge(measure, asked, under, Math.max(under, most * height));
    const wanted = given(asked) ? asked : own[measure] * nearest.height;
    nearest[measure] = Math.max(deep(nearest.height, nearest.crownBase), Math.min(most * nearest.height, Math.max(least * nearest.height, wanted)));
  }
  return { fits: warnings.length === 0, warnings, nearest };
}

/**
 * The size a Cambium tree came out at, measured on its sprays: its top (leaf or wood), how far its leaves reach, the
 * mean of 16 bearings, and how high its lowest leaves hang (`leafReachAndBase`), as Cambium measures it to meet the
 * size asked for. Undefined for a tree without Cambium's sprays: another grower's, a palm.
 */
export function grownSizeOf(tree: GrownTree): CrownSize | undefined {
  const c = tree.cambium;
  if (!c || c.twigs.count === 0) return undefined;
  const t = c.twigs;
  const spray = buildTwigPrototypes(c.twigForm, 1, { leafScaleCm: c.leafScaleCm, tipRadiusM: c.tipRadiusM, leafDroop: c.leafDroop })[0]
    .position.reduce((far, v, i) => (i % 3 === 2 ? Math.max(far, v) : far), 0);
  const ends = new Float64Array(3 * t.count);
  let height = 0;
  for (let k = 0; k < t.count; k++) {
    const reach = spray * t.scale[k];
    ends[3 * k] = t.x[k] + t.dx[k] * reach;
    ends[3 * k + 1] = t.y[k] + t.dy[k] * reach;
    ends[3 * k + 2] = t.z[k] + t.dz[k] * reach;
    height = Math.max(height, ends[3 * k + 1]);
  }
  for (let i = 0; i < tree.skeleton.count; i++) height = Math.max(height, tree.skeleton.y[i]);
  const crown = leafReachAndBase(ends);
  return { height, crownRadius: crown.reach, crownBase: crown.base };
}

/**
 * Where a grown tree is not the size it was asked for: a baked shape's card (`ShapeCard`, its `size` and `grownSize`),
 * or any two sizes. Told of from 15 % of the crown's radius asked for, and for its height and its crown's base from a
 * tenth of the height asked for. A card without `grownSize` has no warnings.
 */
export function checkGrownSize(card: { species: string; size: CrownSize; grownSize?: CrownSize }): GrownWarning[] {
  const { species, size, grownSize } = card;
  if (!grownSize) return [];
  const near = { height: HEIGHT_OFF * size.height, crownRadius: WIDTH_OFF * size.crownRadius, crownBase: BASE_OFF * size.height };
  return (["height", "crownRadius", "crownBase"] as const)
    .filter((m) => Math.abs(grownSize[m] - size[m]) > near[m])
    .map((measure) => ({
      measure, asked: size[measure], grown: grownSize[measure],
      says: `${species}${measure === "height" ? "" : `, ${metres(size.height)} tall`}: ${NAMES[measure]} came out at ${metres(grownSize[measure])}, asked for ${metres(size[measure])}`,
    }));
}
