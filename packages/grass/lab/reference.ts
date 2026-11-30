// Studio reference cards (botanical clump & grazing views from `./references/manifest.json`)
// plus optional user-local field photographs (`./reference/list.ts`), keyed by `Species.name`.

export interface Reference {
  /** The species' name, as the lab's own list has it. */
  species: string;
  file: string;
  /** What the photograph shows, in a line. */
  shows: string;
  credit: string;
  licence: string;
  /** Its page, where the terms are. */
  source: string;
}

export type StudioRefView = "clump" | "tuft" | "grazing" | "sward" | "photo";

export interface ReferenceCard {
  view: StudioRefView;
  label: string;
  url: string;
  shows: string;
  credit: string;
  source?: string;
}

interface StudioManifestEntry {
  latin?: string;
  views?: Partial<Record<Exclude<StudioRefView, "photo">, { file: string; shows?: string }>>;
  credit?: string;
}

interface StudioManifest {
  credit?: string;
  species?: Record<string, StudioManifestEntry>;
}

const found = import.meta.glob<{ REFERENCES?: Reference[] }>("./reference/list.ts", { eager: true });
export const REFERENCES: Reference[] = Object.values(found)[0]?.REFERENCES ?? [];

const manifestMods = import.meta.glob<{ default?: StudioManifest }>("./references/manifest.json", { eager: true });
const STUDIO_MANIFEST: StudioManifest | undefined = Object.values(manifestMods)[0]?.default;

const STUDIO_IMAGES = import.meta.glob<string>("./references/*.{png,jpg,jpeg,webp}", {
  eager: true,
  query: "?url",
  import: "default",
});

const VIEW_LABELS: Record<Exclude<StudioRefView, "photo">, string> = {
  clump: "Clump",
  tuft: "Tuft",
  grazing: "Grazing",
  sward: "Sward",
};

/** Return all studio reference plates + photo cards for a given `Species.name`. */
export function referencesForSpecies(speciesName: string): ReferenceCard[] {
  const out: ReferenceCard[] = [];
  const entry = STUDIO_MANIFEST?.species?.[speciesName];
  if (entry?.views) {
    for (const view of ["clump", "grazing", "tuft", "sward"] as const) {
      const v = entry.views[view];
      if (!v?.file) continue;
      const url = STUDIO_IMAGES[`./references/${v.file}`];
      if (!url) continue;
      out.push({
        view,
        label: VIEW_LABELS[view],
        url,
        shows: v.shows ?? `${speciesName}${entry.latin ? ` (${entry.latin})` : ""} — ${VIEW_LABELS[view]} reference.`,
        credit: entry.credit ?? STUDIO_MANIFEST?.credit ?? "Studio botanical reference",
      });
    }
  }

  const photo = REFERENCES.find((r) => r.species === speciesName);
  if (photo) {
    out.push({
      view: "photo",
      label: "Photo",
      url: new URL(`./reference/${photo.file}`, import.meta.url).href,
      shows: photo.shows,
      credit: `${photo.credit} · ${photo.licence}`,
      source: photo.source,
    });
  }
  return out;
}
