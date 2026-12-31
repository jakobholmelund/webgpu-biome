// What the site's build makes of the pages (../vite.config.ts): links without endings, a page for each place, and the
// credits' list of scans. The test reads the same (../test/site.test.ts).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PLACE_NAMES, type PlaceName } from "../lab/places/names.ts";

export const SITE = "https://biome.graphics/";
const read = (path: string) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");
export const plain = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** A page as it lies on the site: pages are called without their ending, as the host serves them. */
export function sitePage(html: string): string {
  const own = html.match(/property="og:url" content="([^"]+)"/)?.[1];
  // (A page that asks not to be found has nothing to say of itself.)
  const more = own ? [
    `<link rel="canonical" href="${own}" />`, `<meta property="og:type" content="website" />`, `<meta property="og:site_name" content="Biome Graphics" />`,
    `<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`,
  ] : [];
  return html
    .replace(/href="\.\/grove\.html\?place=(\w+)"/g, 'href="./$1"')
    .replace(/href="\.\/(\w+)\.html(?=[#"?])/g, 'href="./$1')
    .replace("</head>", `${[...more, `<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`].map((l) => `  ${l}\n  `).join("")}</head>`);
}

/** The places that have a page of their own on the site. The grove's is grove.html itself. */
export const PLACE_PAGES = (Object.keys(PLACE_NAMES) as PlaceName[]).filter((id) => id !== "grove");
/** A place's own page: the grove's (after `sitePage`), with another name and picture to it. */
export function placePage(grove: string, id: PlaceName): string {
  const { name, title, says, alt } = PLACE_NAMES[id];
  const set = (html: string, from: RegExp, to: string) => { if (!from.test(html)) throw new Error(`grove.html has no ${from}`); return html.replace(from, () => to); };
  const meta = (html: string, key: string, value: string) => set(html, new RegExp(`(?<=(?:name|property)="${key}" content=")[^"]*`), plain(value));
  let html = set(set(set(grove, /<html lang="en"/, `<html lang="en" data-place="${id}"`), /<title>[^<]*/, `<title>${plain(name)} · Biome Graphics`), /(?<=rel="canonical" href=")[^"]*/, SITE + id);
  for (const [key, value] of [["description", says], ["og:title", title], ["og:description", says], ["og:url", SITE + id], ["og:image", `${SITE}share/${id}.jpg`], ["og:image:alt", alt]]) html = meta(html, key, value);
  return html;
}

export interface Scan { name: string; address: string; by: string; /** Null: none of the library's trees wears it. */ use: string | null }
/** The photo scans, as the libraries' own lists have them (trees' SOURCES.md, rocks' ASSETS.md). */
export function scans(): Scan[] {
  const all: Scan[] = [];
  let what = "";
  for (const line of read("../trees/assets/SOURCES.md").split("\n")) {
    if (line.startsWith("## ")) what = line.slice(3).trim();
    const cells = line.split("|").map((c) => c.trim()), link = cells[4]?.match(/^\[(?:ambientCG|Poly Haven): ([^\]]+)\]\((https:\/\/[^)]+)\)/);
    if (!link || (what !== "Bark" && what !== "Leaves") || !cells[6].startsWith("[CC0 1.0")) continue;
    const site = cells[4].startsWith("[ambientCG") ? "ambientCG" : "Poly Haven", by = cells[5].replace(/ \(.*/, "");
    all.push({ name: link[1], address: link[2], by: by === site ? site : `${by}, ${site}`, use: cells[3].startsWith("a host's") ? null : `${what}: ${cells[3]}` });
  }
  const trees = all.length, rocks = (JSON.parse(read("lab/assets/studio/cards.json")) as { rock: { id: string; name: string }[] }).rock;
  for (const [, thing, name, id] of read("../rocks/ASSETS.md").matchAll(/^\| `(\w+)` \| "([^"]+)" \(`(\w+)`\) \|$/gm)) all.push({ name, address: `https://polyhaven.com/a/${id}`, by: "Poly Haven", use: `Rocks and dead wood: ${rocks.find((r) => r.id === thing)?.name ?? thing}` });
  if (!trees || all.length === trees) throw new Error("credits.html: the lists of scans in ../trees/assets/SOURCES.md or ../rocks/ASSETS.md are written otherwise than tools/site-pages.ts reads them");
  return all;
}
const linked = ({ name, address }: Scan) => `<a href="${plain(address)}">${plain(name)}</a>`;
/** Rows for credits.html: the scans that something wears. */
export const scanRows = (): string => scans().filter((s) => s.use).map((s) => `<tr><td>${linked(s)}</td><td>${plain(s.by)}</td><td>${plain(s.use!)}</td></tr>`).join("\n            ");
/** And those that webgpu-trees carries for whoever asks for them by name. */
export function spareScans(): string {
  const spare = scans().filter((s) => !s.use);
  return spare.length ? `<p>webgpu-trees also carries these scans, which none of its own trees uses at present: ${spare.map((s) => `${linked(s)} (${plain(s.by)})`).join(", ")}.</p>` : "";
}
