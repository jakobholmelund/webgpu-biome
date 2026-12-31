// The site's own addresses. A host that serves files alone sends /trees.html on to /trees, one more way for each press:
// so the site's build (`--mode site`) names its pages without the ending, and each place has a name of its own. A dev
// server and the plain build have the files as they lie. (vite.config.ts does the same for the links in the pages' HTML.)

import type { PlaceName } from "./places/names.ts";

const onSite = () => import.meta.env.MODE === "site";
export const pageAt = (page: "grove" | "clouds" | "studio" | "ground" | "trees" | "flora" | "rocks" | "credits"): string => (onSite() ? `./${page}` : `./${page}.html`);
export const placeAt = (place: PlaceName): string => (onSite() ? `./${place}` : place === "grove" ? "./grove.html" : `./grove.html?place=${place}`);

/** What a file taken away says of its pictures. */
export const TERMS = "Where its pictures come from, and their terms: https://biome.graphics/credits";
