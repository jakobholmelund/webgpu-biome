#!/usr/bin/env node
// Many made places at once as the eye sees them (lab/places/made/eye.ts), on one sheet: seconds of plain arithmetic, no
// graphics card, to look at before any of them is drawn. It also says how far the pictures are apart.
//
//   node tools/plan-sheet.mjs --out <file.png> [--from 1] [--many 24] [--columns 6] [--layout tarn] [--wood 0.5]

import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { LAYOUTS, opening, planFor, sound } from "../lab/places/made/compose.ts";
import { apart, drawn, measure } from "../lab/places/made/eye.ts";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const from = Number(arg("--from", 1)), many = Number(arg("--many", 24)), columns = Number(arg("--columns", 6)), layout = arg("--layout", undefined), wood = Number(arg("--wood", 0.5)), big = 4;
const all = [];
let ms = 0;
for (let seed = from; seed < from + many; seed++) {
  const t0 = performance.now(), plan = planFor({ seed, layout, wood });
  ms += performance.now() - t0;
  const seen = opening(plan), m = measure(seen);
  all.push({ plan, seen });
  console.log([seed, plan.layout.padEnd(6), `try ${plan.pick}`, `sound ${sound(plan, m).toFixed(2)}`, `trees ${plan.trees.length}`, `near ${plan.water.near.toFixed(0)}`, `path ${plan.path.length}`, `water ${(100 * m.water).toFixed(0)}`, `sky ${(100 * m.sky).toFixed(0)}`, `rock ${(100 * m.rock).toFixed(0)}`, `sides ${m.sides.map((v) => (100 * v).toFixed(0))}`, `deep ${m.deep.toFixed(0)}`, `sun ${plan.sun.clock}`].join("  "));
}
const { wide, high } = drawn(all[0].seen), w = wide * big, h = high * big, W = w * columns, H = h * Math.ceil(many / columns), image = Buffer.alloc((W * 3 + 1) * H);
all.forEach(({ seen }, n) => { const { rgb } = drawn(seen); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (Math.floor(j / big) * wide + Math.floor(i / big)) * 3, to = (Math.floor(n / columns) * h + j) * (W * 3 + 1) + 1 + ((n % columns) * w + i) * 3; for (let c = 0; c < 3; c++) image[to + c] = i < 2 || j < 2 ? 255 : rgb[k + c]; } });
const part = (type, body) => { const b = Buffer.concat([Buffer.from(type), body]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(body.length); sum.writeUInt32BE(crc32(b)); return Buffer.concat([size, b, sum]); }, head = Buffer.alloc(13);
head.writeUInt32BE(W); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
writeFileSync(arg("--out", "plans.png"), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(image)), part("IEND", Buffer.alloc(0))]));
const pairs = all.flatMap((a, i) => all.slice(0, i).map((b) => ({ same: a.plan.layout === b.plan.layout ? a.plan.layout : "", by: apart(a.seen, b.seen), of: `${b.plan.seed}/${a.plan.seed}` }))), median = (l) => (l.length ? l.sort((a, b) => a - b)[l.length >> 1].toFixed(2) : "-");
console.log(`${(ms / many).toFixed(0)} ms each. Apart: any two ${median(pairs.map((p) => p.by))}; of one layout ${LAYOUTS.map((l) => `${l} ${median(pairs.filter((p) => p.same === l).map((p) => p.by))}`).join(", ")}; the most alike ${pairs.sort((a, b) => a.by - b.by).slice(0, 4).map((p) => `${p.of} ${p.by.toFixed(2)}`).join(", ")}`);
