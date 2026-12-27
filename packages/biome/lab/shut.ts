// What stands in a page's place when it cannot be drawn, or no longer: a picture of what would be there, one plain
// sentence, and a way on. It is laid over the page once; what lies under it can no longer be reached.

import "./shut.css";
import desert from "./assets/opening/desert.avif";
import ground from "./assets/opening/ground.avif";
import grove from "./assets/opening/grove.avif";
import jungle from "./assets/opening/jungle.avif";
import lake from "./assets/opening/lake.avif";
import studio from "./assets/opening/studio.avif";
import { NO_GPU, type NoGpu } from "./gpu.ts";
import { PLACE_NAMES, placeAsked } from "./places/names.ts";
import { made } from "./shelf.ts";

/** `phone`: made for a computer. `lost`: the graphics card stopped. `fetch`: a file did not come. `broke`: anything else. */
export type Why = NoGpu | "phone" | "lost" | "fetch" | "broke";

const WORDS: Readonly<Record<Why, string>> = {
  ...NO_GPU,
  phone: "This page is made for a computer, where it is drawn live.",
  lost: "The browser lost its graphics card, so the picture stopped. Load the page again to go on.",
  fetch: "Some of this page's files did not arrive. The connection may have dropped, or the site is busy.",
  broke: "Something went wrong while this page was being made. Loading it again may help.",
};
const PICTURES = { grove, desert, lake, jungle, studio, ground };

/** Which page this is, by its HTML (`<html data-page>`). */
const subject = () => {
  const { page } = document.documentElement.dataset;
  if (page === "studio") return { name: "Studio", picture: PICTURES.studio };
  if (page === "ground") return { name: "Ground maker", picture: PICTURES.ground };
  const place = placeAsked();
  return { name: PLACE_NAMES[place].name, picture: PICTURES[place] };
};

/** `anyway`: what a press on a button opens after all. `note`: said to whoever runs the page's own server. */
export function shut(why: Why, { anyway, note }: { anyway?: { says: string; open: () => void }; note?: string } = {}): void {
  // (The first reason is the true one: what fails after it fails because of it.)
  if (document.getElementById("shut")) return;
  const { name, picture } = subject(), title = made("h1", { textContent: name, tabIndex: -1 }), ways = made("nav", { ariaLabel: "Where to go" });
  const box = made("section", { id: "shut" }, made("div", { role: "alert" }, title, made("p", { textContent: WORDS[why] }), ...(note ? [made("p", { className: "note" }, made("code", { textContent: note }))] : []), ways));
  box.style.backgroundImage = `url("${picture}")`;
  const under = [...document.body.children].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.inert);
  const again = why === "lost" || why === "fetch" || why === "broke";
  if (again) { const b = made("button", { type: "button", textContent: why === "lost" ? "Load it again" : "Try again" }); b.addEventListener("click", () => location.reload()); ways.append(b); }
  ways.append(made("a", { href: "./", textContent: "To the front page" }));
  if (anyway) {
    const b = made("button", { type: "button", textContent: anyway.says });
    b.addEventListener("click", () => { box.remove(); for (const e of under) e.inert = false; anyway.open(); });
    ways.append(b);
  }
  for (const e of under) e.inert = true;
  document.body.append(box);
  title.focus({ preventScroll: true });
}
