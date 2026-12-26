// The shipped pictures a ground is made of, read in Node as a page reads them: for the tools that make grounds here.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pictureUrls } from "../../src/ground-maker/addresses.ts";
import { cutSheet, tileOf } from "../../src/ground-maker/cuts.ts";
import { readImg } from "./build.mjs";

const work = mkdtempSync(join(tmpdir(), "ground-pictures-")), read = new Map();
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
/** A shipped picture's points, 8 bits, RGBA. */
const pixels = (url, size) => {
  const png = join(work, `${url.replace(/\W+/g, "_")}.png`);
  if (!existsSync(png)) execFileSync("avifdec", [fileURLToPath(url), png], { stdio: "ignore" });
  const { w, h, data } = readImg(png, { channels: 4, ...(size ? { resize: [size, size] } : {}) });
  return { width: w, height: h, data: Uint8Array.from(data, (v) => Math.round(v * 255)) };
};
const once = (key, make) => { if (!read.has(key)) read.set(key, make()); return read.get(key); };
const each = (urls, one) => Object.fromEntries(Object.entries(urls).map(([id, url]) => [id, one(id, url)]));

/** What `makeGround` wants beside a recipe. */
export function picturesFor(recipe) {
  const u = pictureUrls(recipe);
  return {
    leaves: each(u.leaves, (_, l) => once(l.color, () => cutSheet(pixels(l.color), { relief: l.relief ? pixels(l.relief) : undefined }))),
    bits: each(u.bits, (id, url) => once(url, () => cutSheet(pixels(url), { across: id === "twigs" }))),
    rocks: each(u.rocks, (_, url) => once(url, () => tileOf(pixels(url, 512)))),
  };
}
