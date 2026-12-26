// The grove as one of the places: what it is made of is in ../grove.

import { openCookedTrees, unpackCookedTrees } from "webgpu-trees";
import { FIRST, GROVE, LAST, OPENS, SUMMER, YEAR_FIRST, YEAR_LAST } from "../grove/hours.ts";
import { SHAPES, SIDE, heightAt, shore } from "../grove/layout.ts";
import { WIND, makeGrove } from "../grove/scene.ts";
import type { Place } from "./index.ts";

export const GROVE_PLACE: Place = {
  says: "A wood round a pond, at any hour from April to November",
  where: GROVE,
  opens: { clock: OPENS, date: SUMMER },
  day: [FIRST, LAST],
  year: [YEAR_FIRST, YEAR_LAST],
  clouds: { cover: 0.64, seed: 83 },
  wind: WIND,
  views: [[2, 42, -14, 28, -3], [36, 34, 24, 20, 3], [33, 90, 14, 50, 1], [-34, 27, -20, 0, 2], [50, -44, 20, -10, -6], [20, 30, 4, 8, 1]],
  heightAt,
  dry: (x, z) => shore(x, z) > 1.03 && Math.max(Math.abs(x), Math.abs(z)) < SIDE / 2 - 40,
  async make(renderer, clouds, first, telling) {
    telling("Fetching the trees");
    const pack = new URL("../grove/trees.ctrees", import.meta.env.DEV ? new URL("/grove/x", location.origin) : document.baseURI).href, file = await fetch(pack);
    if (!file.ok) throw new Error("grove/trees.ctrees is missing: run node tools/cook-grove.mjs");
    const grove = await makeGrove(renderer, clouds, unpackCookedTrees(await openCookedTrees(await file.arrayBuffer())), first, telling);
    return { ...grove, wood: { stand: grove.stand, pack }, posts: grove.stand.map((t) => ({ x: t.x, z: t.z, r: SHAPES[t.shape].trunkRadius * t.scale + 0.35 })), stones: grove.stones.collider };
  },
};
