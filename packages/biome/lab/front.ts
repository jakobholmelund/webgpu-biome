// The front door (../index.html): lays some of the little pictures from the studio's and the ground maker's own shelves.

import grounds from "./assets/ground/cards.json";
import groundCards from "./assets/ground/grounds.avif";
import cards from "./assets/studio/cards.json";
import plantCards from "./assets/studio/plants.avif";
import rockCards from "./assets/studio/rocks.avif";
import treeCards from "./assets/studio/trees.avif";
import { NO_GPU, noGpu } from "./gpu.ts";
import { pageAt } from "./links.ts";
import { made, sheetAt } from "./shelf.ts";

const card = (name: string, href: string, sheet: string, i: number, of: number): HTMLAnchorElement => {
  const a = made("a", { href, title: name, ariaLabel: name });
  a.style.background = sheetAt(sheet, i, of);
  return a;
};

const SHOWN = {
  tree: [treeCards, ["Oak", "Silver birch", "Weeping willow", "Scots pine", "Southern magnolia", "Spruce", "Stone pine", "Red oak"]],
  plant: [plantCards, ["ladyFern", "foxglove", "lupin", "gentian", "saguaro", "monstera", "lotus", "birdOfParadise"]],
  rock: [rockCards, ["sandstoneHoodoo", "boulderErratic", "basaltColumns", "limestoneStack", "stump", "obsidianChunk", "slateOutcrop", "seaCobbles"]],
} as const;
for (const kind of ["tree", "plant", "rock"] as const) {
  const [sheet, shown] = SHOWN[kind], all: readonly { id: string; name: string }[] = cards[kind];
  for (const id of shown) {
    const i = all.findIndex((t) => t.id === id);
    if (i >= 0) document.getElementById("shelves")!.append(card(all[i].name, `${pageAt("studio")}#${kind}/${encodeURIComponent(id)}`, sheet, i, all.length));
  }
}

const all = Object.keys(grounds.grounds);
const LAID: (keyof typeof grounds.grounds)[] = ["beechFloor", "mapleFall", "pineFloor", "starMoss", "rainforest", "crackedMud", "cobbles", "flagstones", "redDesert", "riverBed", "slateChips", "lavaGravel", "duneSand", "shellBeach", "frostyLeaves", "blackBeach", "brickPath", "meadowThatch"];
for (const id of LAID) document.getElementById("grounds")!.append(card(grounds.grounds[id], `${pageAt("ground")}#${id}/1`, groundCards, all.indexOf(id), all.length));

const why = await noGpu(), need = document.getElementById("need")!;
if (why) { need.textContent = NO_GPU[why]; need.hidden = false; }
