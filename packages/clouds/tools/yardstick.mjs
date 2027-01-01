#!/usr/bin/env node
// How far the clouds are from the exact picture of the same clouds, what their passes cost, and how long an old picture smears after a cut.
//
//   node tools/yardstick.mjs --prove                         is the exact way itself right?
//   node tools/yardstick.mjs --error [--only side,low]       the 12 views against the exact picture (about a minute each, on the graphics card)
//   node tools/yardstick.mjs --pace --smear                  ms a pass at 1920 x 1080 (nothing else may use the card), and frames of smear
//   node tools/yardstick.mjs --going [--how still,fly]       how much of the true picture is left standing still, in the wind, flying, turning and tilting
//   … --paths <n> --seconds <n>   how many paths for every dot, and when to stop short of them (512, 120)
//   … --more            the six further views in their place: other lands, a closed sky, a low sun behind
//   … --anywhere        all of it by the sky for an eye anywhere
//   … --high            by that, the views from over and inside the clouds in place of the twelve
//   … --out <folder>    where the pictures, the numbers and the exact pictures go (default .yardstick)
//   … --known           takes the exact pictures from that folder: right as long as the clouds' shape, the sun and the air have not changed
//   … --paths 64        ways of light a dot (default 512)
//   node tools/yardstick.mjs --against <folder>              the numbers of --out beside those of another run

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { openPage } from "../../../tooling/browser.mjs";
import { slab } from "./slab.mjs";

const has = (name) => process.argv.includes(name), arg = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : or; };
const out = resolve(arg("--out", join(import.meta.dirname, "../.yardstick"))), only = arg("--only", "").split(",").filter(Boolean), paths = Number(arg("--paths", 512)), [wide, high] = arg("--size", "640x360").split("x").map(Number);
const file = join(out, "numbers.json"), written = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}), numbers = written();
if (!["--prove", "--error", "--pace", "--smear", "--going", "--against", "--publish"].some(has)) { console.error("say --prove, --error, --pace, --smear, --going, --publish <folder> or --against <folder>"); process.exit(2); }
mkdirSync(out, { recursive: true });

if (has("--against")) {
  const was = JSON.parse(readFileSync(join(resolve(arg("--against")), "numbers.json"), "utf8")), two = (a, b, digits = 2) => `${(a ?? null) === null ? "-" : a.toFixed(digits)} > ${(b ?? null) === null ? "-" : b.toFixed(digits)}`.padEnd(17);
  console.log(["view".padEnd(9), ...["error", "in the clouds", "light, stops", "too bright by", "edges", "ms", "smear, frames"].map((t) => t.padEnd(17))].join(""));
  for (const [name, n] of Object.entries(numbers)) { const w = was[name] ?? {}; console.log([name.padEnd(9), two(w.error, n.error), two(w.cloudy, n.cloudy), two(w.stops, n.stops), two(w.lean, n.lean), two(w.cover, n.cover), two(w.ms, n.ms), two(w.smear, n.smear, 0)].join("")); }
  process.exit(0);
}

const vite = await createServer({ root: resolve(import.meta.dirname, ".."), logLevel: "error", cacheDir: `node_modules/.vite-tools/${process.pid}`, server: { port: 0, host: "127.0.0.1", hmr: false } });
await vite.listen();
let bad = 0;
const complain = (what) => { bad++; console.log(String(what).slice(0, 1500)); };
async function on(name, how, work) {
  const page = await openPage({ name, width: 640, height: 360, minutes: 40, ...how });
  try {
    await page.navigate(`${vite.resolvedUrls.local[0]}lab/yardstick.html${has("--anywhere") || has("--high") ? "?anywhere" : ""}`);
    for (let i = 0; i < 200 && !(await page.evalJs("return globalThis.ready === true").catch(() => false)); i++) await new Promise((r) => setTimeout(r, 200));
    await work((what, ...args) => page.evalJs(`return await yard.${what}(${args.map((a) => JSON.stringify(a)).join()})`, 900000), await page.evalJs("return yard.names"), await page.evalJs(has("--high") ? "return yard.high" : "return yard.more"));
    for (const e of page.errors) complain(e);
  } catch (e) { complain(e.stack ?? e); for (const x of page.errors) complain(x); } finally { await page.close(); }
}
const views = (names, more = []) => (only.length ? [...names, ...more].filter((n) => only.includes(n)) : has("--more") || has("--high") ? more : names), keep = (name, more) => { const now = written(); now[name] = { ...now[name], ...more }; writeFileSync(file, `${JSON.stringify(now, null, 1)}\n`); };
const saveUrl = (target, url) => writeFileSync(target, Buffer.from(url.split(",")[1], "base64"));
const save = (name, url) => saveUrl(join(out, name), url);

if (has("--prove")) await on("clouds, exact way proved", {}, async (yard) => {
  const { faults, slab: ours, ...views } = await yard("prove", {}), other = slab(150000);
  faults.forEach(complain);
  const check = (what, ok, says) => { console.log(`${ok ? "right" : "WRONG"}  ${what}: ${says}`); if (!ok) bad++; };
  for (const [name, v] of Object.entries(views)) {
    check(`${name}, all white`, Math.abs(v.white - 1) < 1e-4 && v.whiteWorst < 1e-3, `${v.white.toFixed(6)}, worst dot off by ${v.whiteWorst.toFixed(5)}`);
    check(`${name}, straight through`, Math.abs(v.straightFlown - v.straightAdded) < 0.004, `${v.straightFlown.toFixed(4)} flown, ${v.straightAdded.toFixed(4)} added up`);
  }
  check("a slab from below", Math.abs(ours.below - other.mean) < 4 * Math.hypot(other.unsure, ours.grain) + 0.01 * other.mean, `${ours.below.toFixed(5)} here, ${other.mean.toFixed(5)} by other code`);
});
if (has("--error")) await on("clouds yardstick", {}, async (yard, names, more) => {
  for (const name of views(names, more)) {
    const saved = join(out, `${name}.exact`), known = has("--known") && existsSync(saved) ? readFileSync(saved, "utf8") : "";
    const { quick, exact, known: now, faults, seconds, paths: done, name: _, ...n } = await yard("measure", name, { wide, high, paths, known, seconds: Number(arg("--seconds", 120)) });
    faults.forEach(complain);
    save(`${name}-ours.png`, quick); save(`${name}-exact.png`, exact);
    if (now) writeFileSync(saved, now);
    keep(name, known ? { ...n, grain: numbers[name]?.grain } : n);
    console.log(`${name.padEnd(9)} error ${n.error.toFixed(2)} (in the clouds ${n.cloudy.toFixed(2)}, grain ${(n.grain ?? 0).toFixed(2)})  ${n.stops === null ? "no thick cloud to compare" : `light ${n.stops.toFixed(2)} stops, ${n.lean >= 0 ? "too bright" : "too dark"} by ${Math.abs(n.lean).toFixed(2)}`}  edges ${n.cover.toFixed(1)} %  cloud ${(n.ours * 100).toFixed(0)} against ${(n.theirs * 100).toFixed(0)} %  ${known ? "" : `${done} ways, ${seconds.toFixed(0)} s`}`);
  }
});
if (has("--smear")) await on("clouds smear", {}, async (yard, names, more) => {
  for (const name of views(names, more)) { const { faults, frames, first, calm } = await yard("smear", name, {}); faults.forEach(complain); keep(name, { smear: frames }); console.log(`${name.padEnd(9)} smears for ${frames} frames (first ${first.toFixed(2)}, calm ${calm.toFixed(2)})`); }
});
if (has("--going")) await on("clouds going about", {}, async (yard, names, more) => {
  const hows = arg("--how", "still,wind,fly,turn,tilt").split(",");
  for (const name of only.length ? views(names, more) : ["side", "under", "broken", "horizon"]) for (const how of hows) {
    const { faults, off, sharp, grain, shake, picture, real } = await yard("going", name, how, has("--size") ? { wide, high } : {});
    faults.forEach(complain);
    save(`${name}-${how}.png`, picture); save(`${name}-${how}-real.png`, real);
    keep(name, { going: { ...written()[name]?.going, [how]: { off, sharp, grain, shake } } });
    console.log(`${name.padEnd(9)} ${how.padEnd(6)} off by ${off.toFixed(2)}, ${(sharp * 100).toFixed(0)} % of what is fine, grain ${(grain * 100).toFixed(0)} %, trembles ${shake.toFixed(3)}`);
  }
});
if (has("--pace")) await on("clouds pace, by pass", { alone: true, fps: 0 }, async (yard, names, more) => {
  for (const name of views(names, more)) {
    const { faults, passes } = await yard("pace", name, {});
    if (!passes) { complain("this card has no clock"); break; }
    faults.forEach(complain);
    const ms = Object.values(passes).reduce((sum, p) => sum + p.ms * p.times, 0);
    keep(name, { ms, passes });
    console.log(`${name.padEnd(9)} ${ms.toFixed(2)} ms a frame:  ${Object.entries(passes).map(([p, { ms, times }]) => `${p} ${ms.toFixed(2)}${times < 0.99 ? ` every ${Math.round(1 / times)}th` : ""}`).join(", ")}`);
  }
});
if (has("--publish")) {
  const pubDir = resolve(arg("--publish"));
  const reuseDir = arg("--reuse", "") ? resolve(arg("--reuse")) : "";
  const bundlesFile = arg("--bundles", "") ? resolve(arg("--bundles")) : "";
  const sharePath = arg("--share", "") ? resolve(arg("--share")) : "";
  mkdirSync(pubDir, { recursive: true });
  const publishViews = ["side", "behind", "before", "noon", "low", "dusk", "under", "broken", "horizon", "closed", "evening", "lastlight"];
  const reuseNums = reuseDir && existsSync(join(reuseDir, "numbers.json")) ? JSON.parse(readFileSync(join(reuseDir, "numbers.json"), "utf8")) : {};
  const freshViews = new Set(["behind", "dusk", "evening", "lastlight"]);
  let meta = { browser: "", adapter: null, timestamps: false };
  const viewData = {};
  const exacts = {};
  await on("clouds yardstick publish", { alone: true, fps: 0 }, async (yard) => {
    meta = await yard("meta");
    const hero = await yard("heroAndShare");
    hero.faults.forEach(complain);
    saveUrl(join(pubDir, "hero.webp"), hero.heroWebp);
    if (sharePath) { mkdirSync(resolve(sharePath, ".."), { recursive: true }); saveUrl(sharePath, hero.shareJpg); }
    for (const name of publishViews) {
      const reusedPath = reuseDir && !freshViews.has(name) ? join(reuseDir, `${name}.exact`) : "";
      const known = reusedPath && existsSync(reusedPath) ? readFileSync(reusedPath, "utf8") : "";
      if (known && (name === "side" || name === "under")) exacts[name] = known;
      const res = await yard("measure", name, { wide, high, paths: known ? paths : 256, known, seconds: Number(arg("--seconds", 20)) });
      res.faults.forEach(complain);
      saveUrl(join(pubDir, `${name}-ours.webp`), res.quickWebp);
      saveUrl(join(pubDir, `${name}-exact.webp`), res.exactWebp);
      saveUrl(join(pubDir, `${name}-diff.webp`), res.diffWebp);
      if (res.known && (name === "side" || name === "under")) exacts[name] = res.known;
      const paceRes = await yard("pace", name, { wide: 1920, high: 1080, frames: 64 });
      paceRes.faults?.forEach(complain);
      const ms = paceRes.passes ? Object.values(paceRes.passes).reduce((s, p) => s + p.ms * p.times, 0) : null;
      const smearRes = await yard("smear", name, {});
      smearRes.faults.forEach(complain);
      const prevGrain = known ? (reuseNums[name]?.grain ?? null) : res.grain;
      viewData[name] = {
        error: +res.error.toFixed(3),
        cloudy: +res.cloudy.toFixed(3),
        grain: prevGrain !== null ? +Number(prevGrain).toFixed(3) : null,
        stops: res.stops !== null ? +res.stops.toFixed(3) : null,
        lean: res.lean !== null ? +res.lean.toFixed(3) : null,
        cover: +res.cover.toFixed(2),
        ours: +res.ours.toFixed(3),
        theirs: +res.theirs.toFixed(3),
        ms: ms !== null ? +ms.toFixed(3) : null,
        passes: paceRes.passes ? Object.fromEntries(Object.entries(paceRes.passes).map(([k, v]) => [k, { ms: +v.ms.toFixed(3), times: +v.times.toFixed(3) }])) : null,
        smear: smearRes.frames,
        paths: known ? (reuseNums[name]?.paths ?? 512) : res.paths,
        reused: Boolean(known),
      };
      console.log(`publish ${name.padEnd(9)} err=${res.error.toFixed(2)} grain=${(prevGrain ?? 0).toFixed(2)} ms=${ms?.toFixed(2) ?? "-"} smear=${smearRes.frames}`);
    }
    const qRes = await yard("qualities", exacts);
    qRes.faults.forEach(complain);
    const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: resolve(import.meta.dirname, "../../.."), encoding: "utf8" }).trim();
    const bundles = bundlesFile && existsSync(bundlesFile) ? JSON.parse(readFileSync(bundlesFile, "utf8")) : null;
    const report = {
      schema: 1,
      date: new Date().toISOString().slice(0, 10),
      commit,
      browser: meta.browser,
      adapter: meta.adapter,
      resolution: "1920x1080",
      paths: Number(arg("--paths", 512)),
      bundles,
      qualities: qRes.qualities,
      views: viewData,
    };
    writeFileSync(join(pubDir, "numbers.json"), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`published ${pubDir}/numbers.json`);
  });
}
await Promise.race([vite.close(), new Promise((r) => setTimeout(r, 1500))]);
rmSync(vite.config.cacheDir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
