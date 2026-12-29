#!/usr/bin/env node
// A page with its AI connection open, for a trial with a real app and nobody at the screen: a dev server on a free port,
// and the page in the headless, silent Chrome all checks share, as if a person had pressed "Connect your AI" in it.
//
//   node tools/steer-try.mjs [--page "grove.html?seed=7"] [--minutes 4] [--size 1280x720] [--keep <folder>] [--covered]
//
// It prints one line, `ready http://localhost:PORT/mcp`, once an app can speak to that address, holds the page for so
// many minutes (6 at most: there are three places for the whole machine) and goes by itself, or on SIGTERM. It saves
// nothing. What else it has to say goes to stderr. --covered: the tab is as one that lies behind another window, which a
// browser gives no frames. --keep holds Vite's cache from one run to the next, which starts the page sooner.

import { pause, silentChrome } from "./silent-chrome.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const page = arg("--page", "grove.html?seed=7").replace(/^\//, ""), minutes = Math.min(6, Math.max(0.1, Number(arg("--minutes", "4")) || 4)), [width, height] = arg("--size", "1280x720").split("x").map(Number);
const COVERED = `Object.defineProperties(Document.prototype, { hidden: { get: () => true }, visibilityState: { get: () => "hidden" } }); window.requestAnimationFrame = () => 1; window.cancelAnimationFrame = () => {};`;

// (`node` may be a small program that starts the real one, as Volta's is, and a signal then ends that one alone: whoever loses its parent goes too.)
let go = () => process.exit(1);
const parent = process.ppid, alive = setInterval(() => { if (process.ppid !== parent) go(); }, 500);
const chrome = await silentChrome({ width, height, keep: arg("--keep", ""), minutes: minutes + 3 }), { ask, run, said } = chrome;
let ended = false;
const over = new Promise((r) => { go = () => { ended = true; r(); }; });
// (The helper's own way out leaves at once. This one gives the page back first.)
for (const how of ["SIGTERM", "SIGINT"]) { process.removeAllListeners(how); process.on(how, () => go()); }
let failed = false;
try {
  // (What link.ts keeps when a person has pressed the button.)
  await ask("Page.addScriptToEvaluateOnNewDocument", { source: `try { if (!sessionStorage.getItem("biome-steer")) sessionStorage.setItem("biome-steer", JSON.stringify({ key: "trial", app: "" })); } catch {}${process.argv.includes("--covered") ? COVERED : ""}` });
  await ask("Page.navigate", { url: chrome.home + page });
  const t0 = performance.now(), state = () => run(`document.querySelector(".steer")?.dataset.state ?? ""`).catch(() => "");
  let now = "";
  while (!ended && !/^(waiting|on)$/.test(now = await state()) && performance.now() - t0 < 120_000 && !said.some((s) => s.startsWith("exception"))) await pause(250);
  if (ended) { /* (Asked to go before it was there.) */ } else if (!/^(waiting|on)$/.test(now)) { failed = true; console.error(`${page} did not connect (${now || "it has no card"}): ${said.join(" | ").slice(0, 900) || "it said nothing"}`); }
  else {
    console.log(`ready ${chrome.home.replace("127.0.0.1", "localhost")}mcp`);
    console.error(`${page} was there after ${((performance.now() - t0) / 1000).toFixed(1)} s and stays for ${minutes} minutes`);
    await Promise.race([over, pause(minutes * 60_000)]);
  }
  for (const s of [...new Set(said)].slice(0, 12)) console.error(s);
} finally { clearInterval(alive); await chrome.close(); }
process.exit(failed ? 1 : 0);
