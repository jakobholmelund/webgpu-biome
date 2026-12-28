// Which versions a file taken home was made with: a seed gives the same thing again only from the same ones.

import type { Kind } from "./studio/words.ts";

/** The packages' versions, by their folders (vite.config.ts). */
declare const __VERSIONS__: Readonly<Record<"biome" | "trees" | "flora" | "rocks", string>>;

export const BIOME = `webgpu-biome ${__VERSIONS__.biome}`;
const OF: Readonly<Record<Kind, readonly [string, string]>> = { tree: ["webgpu-trees", __VERSIONS__.trees], plant: ["webgpu-flora", __VERSIONS__.flora], rock: ["webgpu-rocks", __VERSIONS__.rocks] };
/** For make.json, by package. */
export const madeWith = (kind: Kind): Record<string, string> => ({ "webgpu-biome": __VERSIONS__.biome, [OF[kind][0]]: OF[kind][1] });
/** The same in words. */
export const madeWithSaid = (kind: Kind): string => `${BIOME} and ${OF[kind].join(" ")}`;
