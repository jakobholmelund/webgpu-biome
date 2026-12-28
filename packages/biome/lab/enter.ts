// The way into the three pages that are drawn live (../grove.html, ../studio.html, ../ground.html): each is fetched only
// where it can be drawn. A phone is asked first, and anything without WebGPU is told so.

import { didNotCome } from "./came.ts";
import { PLACE_NAMES, placeAsked } from "./places/names.ts";
import { shut } from "./shut.ts";

const PAGES = { grove: () => import("./grove.ts"), studio: () => import("./studio.ts"), ground: () => import("./ground.ts") };
const page = document.documentElement.dataset.page as keyof typeof PAGES;

// (What goes wrong once a page has begun, it says itself: this is for one that never came, or fell over at once.)
const open = () => void PAGES[page]().catch((why) => { console.error(why); shut(didNotCome(why) ? "fetch" : "broke"); });

const phone = matchMedia("(hover: none) and (pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
if (!("gpu" in navigator)) shut("none");
else if (phone) shut("phone", { anyway: { says: page === "grove" ? `Open it anyway, ${PLACE_NAMES[placeAsked()].megabytes} MB` : "Open it anyway", open } });
else open();
