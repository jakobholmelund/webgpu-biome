// The places' names and what a link to each is shown with: for the page itself, for what it says when it cannot be drawn
// (../shut.ts), and for the site's build, which gives each place an address of its own (../../vite.config.ts).

export const PLACE_NAMES = {
  grove: { name: "The grove", title: "Walk in the grove", says: "A wood round a pond, drawn live in the page: beeches, birches and a willow, at any hour from April to November.", alt: "Evening by a pond with foxgloves and a weeping willow", megabytes: 29 },
  desert: { name: "The desert", title: "Walk in the desert", says: "A dry river bed under red sandstone towers, drawn live in the page, with saguaros and a wall of basalt columns.", alt: "A dry river bed of rippled sand between red rocks and saguaros", megabytes: 11 },
  lake: { name: "The lake", title: "Walk by the lake", says: "Lupins down to a mountain lake, drawn live in the page, with spruces on the far shore and snow on the peaks.", alt: "Lupins down to a lake, dark spruces and grey peaks behind it", megabytes: 18 },
  jungle: { name: "The jungle", title: "Walk in the jungle", says: "A pool under a waterfall, drawn live in the page, with lotus, lianas, tree ferns and sun through the crowns.", alt: "A waterfall over mossy boulders into a still pool, sunbeams above it", megabytes: 22 },
} as const;
export type PlaceName = keyof typeof PLACE_NAMES;

/** The place a page is asked for: by `?place=`, or by its own address where the site gives it one (`<html data-place>`). */
export function placeAsked(): PlaceName {
  const asked = new URLSearchParams(location.search).get("place") ?? document.documentElement.dataset.place ?? "";
  return Object.hasOwn(PLACE_NAMES, asked) ? (asked as PlaceName) : "grove";
}
