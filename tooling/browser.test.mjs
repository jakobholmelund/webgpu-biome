// The shared browser, its limit and its line, with a keeper and a Chrome of the test's own.
//   node --test tooling/browser.test.mjs      (about 20 s)

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "gck-"));
Object.assign(process.env, { GPU_CHECK_DIR: dir, GPU_CHECK_SLOTS: "2", GPU_CHECK_IDLE_S: "3" });
const { openBrowser, openPage } = await import("./browser.mjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// (WebGPU is only there on a secure page, which about:blank is not and this address is.)
const server = createServer((_req, res) => res.setHeader("content-type", "text/html").end("<!doctype html><title>test</title>"));
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;
const log = () => readFileSync(join(dir, "keeper.log"), "utf8");
const processes = () => spawnSync("ps", ["-Awwo", "pid=,command="], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.includes(dir));
const keeperPid = () => Number(processes().find((l) => l.includes("browser-keeper.mjs"))?.trim().split(" ")[0]);
const settled = async (promise, ms) => (await Promise.race([promise.then(() => "yes"), sleep(ms).then(() => "no")])) === "yes";

after(async () => {
  server.close();
  const pid = keeperPid();
  if (pid) process.kill(pid, "SIGTERM");
  for (let i = 0; i < 80 && processes().length > 0; i++) await sleep(100);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("two checks share one Chrome, apart and at 30 frames a second", async () => {
  const [a, b] = await Promise.all([openPage({ name: "a", width: 700, height: 500, scale: 2 }), openPage({ name: "b" })]);
  try {
    await Promise.all([a.navigate(url), b.navigate(url)]);
    const look = (page) => page.evalJs(`
      let frames = 0;
      const from = performance.now();
      while (performance.now() - from < 1500) { await new Promise(requestAnimationFrame); frames++; }
      return { fps: frames / 1.5, hidden: document.hidden, focus: document.hasFocus(), w: innerWidth, h: innerHeight, ratio: devicePixelRatio,
        gpu: Boolean(await navigator.gpu?.requestAdapter()) };`);
    const [la, lb] = await Promise.all([look(a), look(b)]);
    for (const l of [la, lb]) {
      assert.ok(l.fps > 8 && l.fps < 33, `${l.fps} frames a second`);
      assert.deepEqual([l.hidden, l.focus, l.gpu], [false, true, true]);
    }
    assert.deepEqual([la.w, la.h, la.ratio], [700, 500, 2]);
    assert.equal(log().match(/ started: /g).length, 1);

    const order = await a.evalJs(`
      const seen = [];
      await new Promise((done) => {
        requestAnimationFrame((t) => { seen.push(["one", t]); requestAnimationFrame((u) => { seen.push(["next", u]); done(); }); });
        const no = requestAnimationFrame(() => seen.push(["cancelled", 0]));
        requestAnimationFrame((t) => seen.push(["two", t]));
        cancelAnimationFrame(no);
      });
      return seen;`);
    assert.deepEqual(order.map((o) => o[0]), ["one", "two", "next"]);
    assert.equal(order[0][1], order[1][1], "one frame has one time");
    assert.ok(order[2][1] > order[1][1]);

    await a.evalJs("localStorage.setItem('who', 'a')");
    assert.equal(await b.evalJs("return localStorage.getItem('who')"), null, "storage is each page's own");

    a.errors.length = 0;
    b.errors.length = 0;
    a.send("Runtime.evaluate", { expression: "console.error('from a')" });
    await sleep(200);
    assert.deepEqual([a.errors, b.errors], [["console.error: from a"], []]);
    await assert.rejects(a.send("Browser.close"), /shared/);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});

test("a check may have several pages in one place", async () => {
  const check = await openBrowser({ name: "two pages", hideScrollbars: true });
  try {
    const pageIn = async (browserContextId) => {
      const { targetId } = await check.cdp("Target.createTarget", { url: "about:blank", ...(browserContextId ? { browserContextId } : {}) });
      const { sessionId } = await check.cdp("Target.attachToTarget", { targetId, flatten: true });
      const loaded = new Promise((done) => { const off = check.listen((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") done(off()); }); });
      await check.cdp("Page.navigate", { url }, sessionId);
      await loaded;
      return async (body) => (await check.cdp("Runtime.evaluate", { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
    };
    const { browserContextId } = await check.cdp("Target.createBrowserContext");
    const [one, two, three] = [await pageIn(browserContextId), await pageIn(), await pageIn()];
    await two("localStorage.setItem('who', 'two');");
    assert.deepEqual([await one("return localStorage.getItem('who');"), await three("return localStorage.getItem('who');")], [null, "two"], "a context's storage is its own, and pages with none named share one");
    const looks = await Promise.all([one, two, three].map((run) => run(`
      let frames = 0;
      const from = performance.now();
      while (performance.now() - from < 1200) { await new Promise(requestAnimationFrame); frames++; }
      return { fps: frames / 1.2, hidden: document.hidden, focus: document.hasFocus() };`)));
    for (const l of looks) {
      assert.ok(l.fps > 8 && l.fps < 33, `${l.fps} frames a second`);
      assert.deepEqual([l.hidden, l.focus], [false, true]);
    }
    // One place for the three: the second of the two is free.
    const other = openPage({ name: "beside" });
    assert.ok(await settled(other, 5000));
    await (await other).close();
    await assert.rejects(check.cdp("Browser.close"), /shared/);
  } finally {
    await check.close();
  }
  await assert.rejects(check.cdp("Target.getTargets"), /closed/);
});

test("a third check waits, and the line keeps its order", async () => {
  const [a, b] = [await openPage({ name: "a" }), await openPage({ name: "b" })];
  const came = [];
  const c = openPage({ name: "c" }).then((p) => (came.push("c"), p));
  await sleep(150);
  const alone = openPage({ name: "alone", alone: true }).then((p) => (came.push("alone"), p));
  await sleep(150);
  const d = openPage({ name: "d" }).then((p) => (came.push("d"), p));
  assert.equal(await settled(c, 700), false);
  await a.close();
  const pageC = await c;
  await b.close();
  // (One place is free now, but the next in line wants both.)
  assert.equal(await settled(alone, 700), false);
  await pageC.close();
  const pageAlone = await alone;
  assert.equal(await settled(d, 700), false);
  await pageAlone.close();
  await (await d).close();
  assert.deepEqual(came, ["c", "alone", "d"]);
});

test("a short check does not wait behind one that waits for a long one", async () => {
  // (Each once, for the keeper to know how long it takes.)
  const long = await openPage({ name: "long" });
  await (await openPage({ name: "short" })).close();
  await sleep(4000);
  await long.close();
  const again = await openPage({ name: "long" });
  let ran = false;
  const alone = openPage({ name: "wants it all", alone: true }).then((p) => ((ran = true), p));
  await sleep(150);
  const unknown = openPage({ name: "never seen" });
  const short = await openPage({ name: "short" }); // (would hang here if it waited)
  await short.close();
  assert.equal(await settled(unknown, 300), false, "one never seen may be long, and waits");
  assert.equal(ran, false);
  await again.close();
  await (await alone).close();
  await (await unknown).close();
});

test("a check that is killed gives its place back, and its tab goes", async () => {
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    `const { openPage } = await import(${JSON.stringify(fileURLToPath(new URL("./browser.mjs", import.meta.url)))});
     const p = await openPage({ name: "killed", alone: true }); await p.navigate("data:text/html,left behind"); console.log("in"); setInterval(() => {}, 1000);`],
  { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => child.stdout.once("data", r));
  const waits = openPage({ name: "after" });
  assert.equal(await settled(waits, 500), false);
  child.kill("SIGKILL");
  const page = await waits;
  await sleep(300);
  const { targetInfos } = await page.send("Target.getTargets", {}, null);
  assert.equal(targetInfos.some((t) => t.url.includes("left behind")), false);
  await page.close();
});

test("a check that hangs loses its place", async () => {
  const hangs = async () => {
    const page = await openPage({ name: "hangs", minutes: 0.05 });
    try { await page.evalJs("await new Promise(() => {})"); } finally { await page.close(); }
  };
  await assert.rejects(hangs(), /held its place/);
});

test("a crashed GPU process ends that Chrome's use", async () => {
  const page = await openPage({ name: "crashes" });
  await page.navigate(url);
  await page.evalJs("await navigator.gpu.requestAdapter()");
  const before = log().match(/ started: /g).length;
  await (await openPage({ name: "looks" })).close();
  await page.send("Browser.crashGpuProcess", {}, null).catch(() => {});
  await sleep(1000);
  await page.close();
  const next = await openPage({ name: "next" });
  await next.navigate(url);
  assert.equal(await next.evalJs("return Boolean(await navigator.gpu.requestAdapter())"), true);
  await next.close();
  assert.equal(log().match(/ started: /g).length, before + 1);
});

test("a killed keeper is replaced and leaves no Chrome", async () => {
  const page = await openPage({ name: "bereft" });
  const old = keeperPid();
  process.kill(old, "SIGKILL");
  await sleep(200);
  await assert.rejects(page.evalJs("return 1"), /keeper went away/);
  await page.close();
  await (await openPage({ name: "new keeper" })).close();
  assert.notEqual(keeperPid(), old);
  assert.equal(readdirSync(dir).filter((n) => n.startsWith("profile-")).length, 1);
  assert.match(log(), /left by a keeper that was killed/);
});

test("with nothing to do, the keeper and Chrome go", async () => {
  for (let i = 0; i < 140 && processes().length > 0; i++) await sleep(100);
  assert.deepEqual(processes(), []);
  await (await openPage({ name: "comes back" })).close();
});
