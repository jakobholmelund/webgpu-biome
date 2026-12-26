// The front door (../index.html): lays the little pictures of the studio's and the ground maker's own shelves.

import { GROUND_RECIPES, type GroundRecipeId } from "../src/ground-maker/recipes.ts";
import groundCards from "./assets/ground/grounds.avif";
import cards from "./assets/studio/cards.json";
import plantCards from "./assets/studio/plants.avif";
import rockCards from "./assets/studio/rocks.avif";
import treeCards from "./assets/studio/trees.avif";

/** A picture out of a sheet of eight a row, as a link. */
function card(name: string, to: string, sheet: string, i: number, of: number): HTMLAnchorElement {
  const a = Object.assign(document.createElement("a"), { href: to, title: name }), rows = Math.ceil(of / 8);
  a.setAttribute("aria-label", name);
  a.style.background = `#2b352c url("${sheet}") ${((i % 8) / 7) * 100}% ${rows > 1 ? (Math.floor(i / 8) / (rows - 1)) * 100 : 0}% / 800% ${rows * 100}%`;
  return a;
}

const SHOWN = {
  tree: [treeCards, { Oak: "Oak", "Silver birch": "Silver birch", "Weeping willow": "Weeping willow", "Scots pine": "Scots pine", "Southern magnolia": "Southern magnolia", Spruce: "Norway spruce", "Stone pine": "Stone pine", "Red oak": "Red oak" }],
  plant: [plantCards, { ladyFern: "Lady fern", foxglove: "Foxglove", lupin: "Lupin", gentian: "Gentian", saguaro: "Saguaro", monstera: "Swiss cheese plant", lotus: "Lotus", birdOfParadise: "Bird of paradise" }],
  rock: [rockCards, { sandstoneHoodoo: "Balanced rock", boulderErratic: "Boulder left by the ice", basaltColumns: "Basalt columns", limestoneStack: "Limestone stack", stump: "Stump", obsidianChunk: "Obsidian", slateOutcrop: "Slate outcrop", seaCobbles: "Sea cobbles" }],
} as const;
const shelves = document.getElementById("shelves")!, grounds = document.getElementById("grounds")!;
for (const [kind, [sheet, names]] of Object.entries(SHOWN)) {
  const order: readonly string[] = cards[kind as keyof typeof cards];
  for (const [id, name] of Object.entries(names)) shelves.append(card(name, `./lab/studio.html#${kind}/${encodeURIComponent(id)}/1`, sheet, order.indexOf(id), order.length));
}

const all = Object.keys(GROUND_RECIPES) as GroundRecipeId[];
const LAID: GroundRecipeId[] = ["beechFloor", "mapleFall", "pineFloor", "starMoss", "rainforest", "crackedMud", "cobbles", "flagstones", "redDesert", "riverBed", "slateChips", "lavaGravel", "duneSand", "shellBeach", "frostyLeaves", "blackBeach", "brickPath", "meadowThatch"];
for (const id of LAID) grounds.append(card(GROUND_RECIPES[id].name, `./lab/ground.html#${id}/1`, groundCards, all.indexOf(id), all.length));

if (!("gpu" in navigator)) document.getElementById("need")!.hidden = false;
