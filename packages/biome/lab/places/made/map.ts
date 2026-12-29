// A made place from above, for whoever works on it: land and water, the trees as wide as their crowns, the path, where one
// starts and where the person stands, and a grid that says how far ahead and to the right each thing is. Ahead is up.

import { clamp01 } from "./chance.ts";
import { putStone } from "../stones.ts";
import { type Ground, type Plan, bouldersOf, shapesOf, dealtShapes } from "./compose.ts";
import { ACROSS } from "./eye.ts";
import { type Here, kindOf, thingsNear } from "./tell.ts";

export const MAP = 768;
/** What it shows: metres ahead of the first spot, and to its right. */
export const SHOWN = { behind: -70, ahead: 150, side: 110 } as const;
const PER = MAP / (2 * SHOWN.side), CELL = 2, STEP = 20;
const CROWNS: Readonly<Record<string, string>> = { spruce: "#1f4a35", youngSpruce: "#2f6b48", pine: "#3f6a3a", birch: "#8fae3c", slimBirch: "#a9c152" };
/** Those of other woods, by what is in their names. */
const crownOf = (kind: string) => CROWNS[kind] ?? ([[/spruce/i, "#1f4a35"], [/pine/i, "#3f6a3a"], [/birch/i, "#8fae3c"], [/larch/i, "#7fa04a"], [/beech/i, "#4f7f35"], [/oak/i, "#5f7a33"], [/willow/i, "#8fa878"], [/alder|ash|hornbeam/i, "#46703a"], [/aspen/i, "#93b058"], [/rowan/i, "#6d9046"]] as const).find(([is]) => is.test(kind))?.[1] ?? "#d9a441";
const SOWN: Readonly<Record<string, string>> = { lupin: "#6a4fc0", pinkLupin: "#d468a8", whiteLupin: "#ffffff", daisy: "#fffbe0", poppy: "#e2401f", cornflower: "#2f63e0", yarrow: "#f3efd6", fireweed: "#c43c93", gentian: "#2437c9", edelweiss: "#f2f2ea", meadowsweet: "#f4ecc6", redCampion: "#d8487f", fern: "#3f8a34", bilberry: "#33506b", any: "#d58ad0" };

type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function drawMap(pen: Pen, plan: Plan, ground: Ground, here?: Here): void {
  const { ahead, aside, at, inland, heightAt, pathAt } = ground, X = (r: number) => (r + SHOWN.side) * PER, Y = (f: number) => (SHOWN.ahead - f) * PER, spot = (x: number, z: number) => [X(aside(x, z)), Y(ahead(x, z))] as const;
  // ---- Land and water, lit from the upper left ----
  const n = MAP / CELL, dots = new Uint8ClampedArray(MAP * MAP * 4), high = new Float32Array((n + 1) * (n + 1)), across = CELL / PER;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) high[j * (n + 1) + i] = heightAt(...at(SHOWN.ahead - (j * CELL) / PER, (i * CELL) / PER - SHOWN.side));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const [x, z] = at(SHOWN.ahead - ((j + 0.5) * CELL) / PER, ((i + 0.5) * CELL) / PER - SHOWN.side), d = inland(x, z), k = j * (n + 1) + i, h = high[k], light = 1 + 0.9 * Math.max(-0.45, Math.min(0.45, (h - high[k + 1] + h - high[k + n + 1]) / -across / 2));
    const c = d < 0 ? [70 - 40 * clamp01(-d / 25), 135 - 55 * clamp01(-d / 25), 165 - 30 * clamp01(-d / 25)] : pathAt(x, z) > -0.4 ? [205, 178, 130] : d < 5 * plan.water.beach ? [188, 182, 168] : [146 + 2.2 * h, 168 + 0.8 * h, 92 + 2.2 * h].map((v) => v * light);
    for (let b = 0; b < CELL; b++) for (let a = 0; a < CELL; a++) dots.set([c[0], c[1], c[2], 255], ((j * CELL + b) * MAP + i * CELL + a) * 4);
  }
  const land = pen.createImageData(MAP, MAP);
  land.data.set(dots);
  pen.putImageData(land, 0, 0);

  const round = (x: number, z: number, r: number, fill: string | null, line?: string) => { const [px, py] = spot(x, z); pen.beginPath(); pen.arc(px, py, Math.max(1.5, r * PER), 0, 7); if (fill) { pen.fillStyle = fill; pen.fill(); } if (line) { pen.strokeStyle = line; pen.stroke(); } };
  pen.lineWidth = 1.5;
  for (const p of plan.sown) { pen.globalAlpha = 0.25 + 0.45 * p.much; round(p.x, p.z, p.r, p.much ? SOWN[p.kind] ?? SOWN.any : null, "#ffffffc0"); pen.globalAlpha = 1; }
  for (const h of plan.heads) round(h.x, h.z, Math.min(h.long, h.wide) / 2, "#8d8a84a0");
  const shapes = shapesOf(plan), first = dealtShapes(plan).length;
  // (The person's own stand out: they are what is looked for.)
  for (const t of [...plan.trees].sort((a, b) => shapes[a.shape].height * a.scale - shapes[b.shape].height * b.scale)) round(t.x, t.z, shapes[t.shape].crownRadius * t.scale, t.shape >= first ? "#d9a441" : crownOf(kindOf(t.shape, plan)), "#0003");
  for (const s of bouldersOf(plan, ground)) round(s.x, s.z, Math.max(0.6, s.wide / 2), "#b9b6af", "#0005");
  for (const s of plan.stones) round(s.x, s.z, Math.max(0.8, putStone(s, plan.seed * 13).wide / 2), "#e8e5df", "#333");

  // ---- The grid ----
  pen.textBaseline = "middle";
  pen.textAlign = "center";
  const write = (text: string, x: number, y: number, size = 12, colour = "#fff") => { pen.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`; pen.lineWidth = 3; pen.strokeStyle = "#10160fe0"; pen.strokeText(text, x, y); pen.fillStyle = colour; pen.fillText(text, x, y); };
  pen.lineWidth = 1;
  for (let v = -100; v <= SHOWN.ahead; v += STEP) {
    pen.strokeStyle = v ? "#ffffff30" : "#ffffff90";
    if (Math.abs(v) < SHOWN.side) { pen.beginPath(); pen.moveTo(X(v), 0); pen.lineTo(X(v), MAP); pen.stroke(); }
    if (v > SHOWN.behind) { pen.beginPath(); pen.moveTo(0, Y(v)); pen.lineTo(MAP, Y(v)); pen.stroke(); }
  }
  for (let v = -100; v <= SHOWN.ahead; v += STEP) { if (Math.abs(v) < SHOWN.side) write(v ? `right ${v}` : "0", X(v), MAP - 10); if (v > SHOWN.behind + 5 && v < SHOWN.ahead - 2) write(v ? `ahead ${v}` : "0", 31, Y(v)); }

  // ---- Where one starts, where the person is, and the names of what stands near them ----
  const looks = (x: number, z: number, toward: number, colour: string, name: string) => {
    const [px, py] = spot(x, z), turn = toward - plan.stand.bearing, half = Math.atan(ACROSS), far = 26 * PER;
    pen.beginPath(); pen.moveTo(px, py); pen.arc(px, py, far, turn - half - Math.PI / 2, turn + half - Math.PI / 2); pen.closePath();
    pen.fillStyle = `${colour}38`; pen.fill(); pen.strokeStyle = colour; pen.lineWidth = 1.5; pen.stroke();
    pen.beginPath(); pen.arc(px, py, 5, 0, 7); pen.fillStyle = colour; pen.fill(); pen.strokeStyle = "#10160f"; pen.stroke();
    taken.push([px, py + 15, name.length * 3.6 + 3, 9]);
    write(name, px, py + 15, 12, colour);
  };
  const taken: (readonly [number, number, number, number])[] = [], [sx, sz, tx, tz] = plan.views[0], apart = !here || Math.hypot(here.x - sx, here.z - sz) > 5;
  if (apart) looks(sx, sz, Math.atan2(tx - sx, -(tz - sz)), "#ffd75e", "start");
  if (here) looks(here.x, here.z, here.toward, "#ff7a5c", apart ? "person" : "person, at the start");
  for (const t of thingsNear(plan, ground, 45, here).slice(0, 70)) {
    const [px, py] = spot(t.x, t.z), wide = t.id.length * 3.2 + 3;
    if (px < wide || px > MAP - wide || py < 8 || py > MAP - 24 || taken.some(([x, y, w, h]) => Math.abs(x - px) < w + wide && Math.abs(y - py) < h + 6)) continue;
    taken.push([px, py, wide, 6]);
    write(t.id, px, py, 10.5);
  }
}
