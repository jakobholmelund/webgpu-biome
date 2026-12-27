// A library's own page (../trees.html, ../flora.html, ../rocks.html): its whole shelf, each thing the way to it in the studio.

import cards from "./assets/studio/cards.json";
import plantCards from "./assets/studio/plants-large.avif";
import rockCards from "./assets/studio/rocks-large.avif";
import treeCards from "./assets/studio/trees-large.avif";
import { pageAt } from "./links.ts";
import { made, sheetAt } from "./shelf.ts";

const SHEETS = { tree: treeCards, plant: plantCards, rock: rockCards };
const kind = document.body.dataset.kind as keyof typeof SHEETS, things: readonly { id: string; name: string; latin?: string; shelf: string }[] = cards[kind];
const shelves = new Map<string, HTMLElement[]>();
things.forEach(({ id, name, latin, shelf }, i) => {
  const picture = made("i");
  picture.style.background = sheetAt(SHEETS[kind], i, things.length);
  const card = made("a", { href: `${pageAt("studio")}#${kind}/${encodeURIComponent(id)}` }, picture, made("b", { textContent: name }), ...(latin ? [made("span", { textContent: latin, lang: "la" })] : []));
  shelves.set(shelf, [...(shelves.get(shelf) ?? []), made("li", {}, card)]);
});
document.getElementById("shelf")!.replaceChildren(...[...shelves].flatMap(([shelf, all]) => [made("h3", { textContent: shelf }), made("ul", {}, ...all)]));
