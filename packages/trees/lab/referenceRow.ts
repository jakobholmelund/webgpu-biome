// The reference row's pictures (lab/references/manifest.json, made by tools/references/build.mjs): the
// owner's AI-generated pictures of each species from the four views the gallery's reference row draws ours
// from (views.ts REF_VIEWS), plus optional winter leafless sets (`-bare`) and sapling-to-mature lineups (`-ages`).
// Plain data, read here, so the gallery and the tests read it the same way.

export type RefMode = "leaf" | "bare" | "ages" | "ages-bare";

export interface RefPicture {
  /** The set it belongs to: a species may have two (another tree of it), or a `-bare` / `-ages` variant. */
  set: string;
  /** The library's species it stands for, by name. */
  species: string;
  /** Its view, as the pictures name them: tee, 60m, under, foot, or ages. */
  view: string;
  /** Its file, in lab/references/. */
  file: string;
  /** The owner's original it was made from. */
  source: string;
  width: number;
  height: number;
}

export interface RefManifest {
  about: string;
  views: { name: string; gallery: string; label: string }[];
  sets: Record<string, { species: string; note: string; bare?: boolean; ages?: boolean }>;
  references: RefPicture[];
}

export interface RefSet {
  set: string;
  note: string;
  bare?: boolean;
  ages?: boolean;
  /** Its pictures by view (tee, 60m, under, foot, or ages); a view it lacks is not there. */
  pictures: Map<string, RefPicture>;
}

export function readManifest(text: string): RefManifest {
  return JSON.parse(text) as RefManifest;
}

function matchesMode(info: { bare?: boolean; ages?: boolean }, mode: RefMode): boolean {
  switch (mode) {
    case "leaf":
      return !info.bare && !info.ages;
    case "bare":
      return Boolean(info.bare) && !info.ages;
    case "ages":
      return !info.bare && Boolean(info.ages);
    case "ages-bare":
      return Boolean(info.bare) && Boolean(info.ages);
  }
}

/** A species' sets of reference pictures for a mode (`"leaf"` by default), in the manifest's order. */
export function setsFor(m: RefManifest, species: string, mode: RefMode = "leaf"): RefSet[] {
  const out: RefSet[] = [];
  for (const [set, info] of Object.entries(m.sets)) {
    if (info.species !== species || !matchesMode(info, mode)) continue;
    const pictures = new Map(m.references.filter((r) => r.set === set).map((r) => [r.view, r]));
    if (pictures.size > 0) out.push({ set, note: info.note, ...(info.bare ? { bare: true } : {}), ...(info.ages ? { ages: true } : {}), pictures });
  }
  return out;
}

/** The species the manifest has pictures of in the given mode (`"leaf"` by default), by name. */
export function speciesWithReferences(m: RefManifest, mode: RefMode = "leaf"): Set<string> {
  const out = new Set<string>();
  for (const r of m.references) {
    const info = m.sets[r.set];
    if (info && matchesMode(info, mode)) out.add(r.species);
  }
  return out;
}

const EVERGREEN_BROADLEAVES = new Set(["Eucalyptus", "Coast live oak", "Holm oak", "Pacific madrone", "Monterey cypress", "Shrub"]);

/** Whether a species sheds its leaves in winter (including European larch, the deciduous conifer). */
export function isDeciduous(sp: { name: string; latin?: string; architecture: string; leafKind: string }): boolean {
  if (sp.architecture === "palm" || sp.leafKind === "pine") return false;
  if (sp.architecture === "conifer") return sp.latin === "Larix decidua" || sp.name === "European larch";
  return !EVERGREEN_BROADLEAVES.has(sp.name);
}
