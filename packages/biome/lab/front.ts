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

// ---- "Make your own place" launcher ----
const makeGo = document.querySelector<HTMLAnchorElement>("#makeGo");
const makeRoll = document.querySelector<HTMLButtonElement>("#makeRoll");
const makeSeed = document.querySelector<HTMLInputElement>("#makeSeed");
const makeWoods = document.querySelector<HTMLSelectElement>("#makeWoods");
const makeLayout = document.querySelector<HTMLSelectElement>("#makeLayout");
const makeWeather = document.querySelector<HTMLSelectElement>("#makeWeather");
const makeTime = document.querySelector<HTMLSelectElement>("#makeTime");
const makeShafts = document.querySelector<HTMLInputElement>("#makeShafts");
const placeMaker = document.querySelector<HTMLFormElement>("#placeMaker");

if (makeGo && makeSeed && makeWoods && makeLayout && makeWeather && makeTime && makeShafts && placeMaker) {
  const syncMakeHref = () => {
    const seed = Math.max(0, Math.min(999999, Math.trunc(Number(makeSeed.value)) || 0));
    const params = new URLSearchParams();
    params.set("seed", String(seed));
    if (makeWoods.value && makeWoods.value !== "mountain") params.set("woods", makeWoods.value);
    else if (seed >= 25) params.set("woods", "mountain");
    if (makeLayout.value) params.set("layout", makeLayout.value);
    if (makeWeather.value) params.set("weather", makeWeather.value);
    if (makeTime.value) params.set("time", makeTime.value);
    if (makeShafts.checked) params.set("shafts", "1");
    makeGo.href = `${pageAt("grove")}?${params.toString()}`;
  };
  for (const el of [makeSeed, makeWoods, makeLayout, makeWeather, makeTime, makeShafts]) {
    el.addEventListener("input", syncMakeHref);
    el.addEventListener("change", syncMakeHref);
  }
  placeMaker.addEventListener("submit", (e) => { e.preventDefault(); syncMakeHref(); location.href = makeGo.href; });
  makeRoll?.addEventListener("click", () => {
    makeSeed.value = String(Math.floor(Math.random() * 999999) + 1);
    syncMakeHref();
  });
  syncMakeHref();
}
