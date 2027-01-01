// The way from a person's AI app to their open page (tools/steer-link.ts): who may speak to it, what it says in MCP, and
// how a call goes to the tab and back. The app and the tab are both played here, over real HTTP.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type IncomingHttpHeaders, type IncomingMessage, createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { LAYOUTS, LIGHTS, SEASONS } from "../lab/places/made/compose.ts";
import { LEADERS, MOUNTAINS } from "../lab/places/made/edits.ts";
import { type Bench, createDesk } from "../lab/steer/desk.ts";
import type { Words } from "../lab/steer/words.ts";
import { HERE, OPENS, PROTOCOLS, addressOf, argsOf, createSteerLink, thingCalled } from "../tools/steer-link.ts";

const things = JSON.parse(readFileSync(new URL("../lab/assets/studio/cards.json", import.meta.url), "utf8"));
interface Answer { status: number; headers: IncomingHttpHeaders; text: string }
type Any = any;

/** A server with the link in it, and with what stands behind the link. */
async function serve(t: TestContext, set: { wait?: number; deal?: () => number } = {}) {
  const link = createSteerLink({ things, deal: () => 41, ...set });
  const server = createServer((req, res) => { if (!link(req, res)) res.writeHead(200, { "content-type": "text/plain" }).end("the page's own"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo, host = `localhost:${port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  const ask = (method: string, path: string, headers: Record<string, string> = {}, body?: string) => new Promise<Answer>((done, fail) => {
    const r = request({ host: "127.0.0.1", port, method, path, headers: { host, ...headers } }, (res) => { let text = ""; res.setEncoding("utf8").on("data", (c) => (text += c)).on("end", () => done({ status: res.statusCode!, headers: res.headers, text })); });
    r.on("error", fail);
    r.end(body);
  });
  let ids = 0;
  /** An app: one question of MCP's, and what it answers. */
  const rpc = async (method: string, params?: unknown, headers: Record<string, string> = {}) => { const r = await ask("POST", "/mcp", { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, JSON.stringify({ jsonrpc: "2.0", id: ++ids, method, params })); return { ...r, body: JSON.parse(r.text) as Any }; };
  const call = async (name: string, args: unknown = {}, headers = {}) => (await rpc("tools/call", { name, arguments: args }, headers)).body.result as { content: Any[]; isError?: boolean };
  /** A tab: what comes to it, and what it sends. */
  const tab = (key = "k", { page = "place", hidden = "0" } = {}) => new Promise<Any>((done, fail) => {
    const from = { "sec-fetch-site": "same-origin" }, heard: { event: string; data: Any }[] = [], wanting: ((e: { event: string; data: Any }) => void)[] = [];
    let id = "";
    const r = request({ host: "127.0.0.1", port, path: `/steer/tab?key=${key}&page=${page}&hidden=${hidden}`, headers: { host, ...from } }, (res: IncomingMessage) => {
      let left = "";
      res.on("error", () => {});
      res.setEncoding("utf8").on("data", (c: string) => {
        left += c;
        for (let at; (at = left.indexOf("\n\n")) >= 0; left = left.slice(at + 2)) {
          const event = left.slice(0, at).match(/^event: (.*)$/m)?.[1], data = JSON.parse(left.slice(0, at).match(/^data: (.*)$/m)?.[1] ?? "null");
          if (!event) continue;
          if (event === "hello") { id = data.id; done(self); } else if (wanting.length) wanting.shift()!({ event, data }); else heard.push({ event, data });
        }
      });
    });
    const post = (path: string, body: object, headers: Record<string, string> = from) => ask("POST", path, { "content-type": "application/json", ...headers }, JSON.stringify({ tab: id, ...body }));
    const self = { heard, post, next: () => new Promise<{ event: string; data: Any }>((come) => { const e = heard.shift(); if (e) come(e); else wanting.push(come); }), answer: (callId: string, said: object) => post("/steer/answer", { id: callId, ...said }), leave: () => r.destroy() };
    r.on("error", () => {});
    r.setTimeout(20_000, () => fail(new Error("no hello")));
    r.end();
  });
  return { ask, rpc, call, tab, host, port };
}

test("only this machine, by its own name, and no other site", async (t) => {
  const { ask, host, port } = await serve(t), hello = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), post = (headers: Record<string, string>) => ask("POST", "/mcp", { "content-type": "application/json", ...headers }, hello);
  assert.equal((await post({})).status, 200);
  assert.equal((await post({ host: `127.0.0.1:${port}` })).status, 200);
  assert.equal((await post({ origin: `http://${host}` })).status, 200);
  for (const headers of [{ host: "evil.example" }, { host: `localhost.evil.example:${port}` }, { host: "biome.graphics" }, { host: "localhost@evil.example" }, { origin: "https://evil.example" }, { origin: "null" }, { origin: "http://localhost:1" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }] as unknown as Record<string, string>[]) assert.equal((await post(headers)).status, 403, JSON.stringify(headers));
  // Handed on by a tunnel or a proxy on this machine: then it is anybody's.
  for (const h of ["x-forwarded-for", "x-forwarded-host", "forwarded", "via"]) assert.equal((await post({ [h]: "203.0.113.9" })).status, 403, h);

  // The tab's side: from these pages alone, and only a browser says so.
  for (const headers of [{}, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }, { "sec-fetch-site": "same-origin", origin: "https://evil.example" }, { "sec-fetch-site": "same-origin", host: "evil.example" }] as unknown as Record<string, string>[]) {
    assert.equal((await ask("GET", "/steer/tab?key=a", headers)).status, 403, JSON.stringify(headers));
    assert.equal((await ask("POST", "/steer/answer", headers, "{}")).status, 403, JSON.stringify(headers));
  }
  assert.deepEqual([(await ask("GET", "/steer/here")).text, (await ask("GET", "/steer/here", { host: "evil.example" })).status], [HERE, 403]);
  assert.equal((await ask("GET", "/grove.html?seed=7")).text, "the page's own");
  assert.equal((await ask("GET", "/mcpx")).text, "the page's own");
});

test("too much, or no sense, is refused and nothing falls over", async (t) => {
  const { ask, rpc, tab } = await serve(t), post = (body: string) => ask("POST", "/mcp", { "content-type": "application/json" }, body);
  assert.equal((await post("x".repeat(300_000))).status, 413);
  assert.equal((await post("{")).status, 400);
  // (Deeper than any edit, and a why that is no text: the tab does not get them.)
  const deep = JSON.parse(`${"[".repeat(5000)}${"]".repeat(5000)}`);
  assert.deepEqual([argsOf("change", { why: "x", edits: deep }), argsOf("change", { why: { toString: 1 }, edits: [] })], [{}, { edits: [] }]);
  assert.equal((await post("7")).status, 400);
  assert.equal((await post(JSON.stringify(Array(30).fill({ jsonrpc: "2.0", id: 1, method: "ping" })))).status, 400);
  assert.equal((await ask("GET", "/mcp")).status, 405);
  assert.equal((await rpc("resources/list")).body.error.code, -32601);
  assert.equal((await rpc("tools/call", { name: "constructor" })).body.error.code, -32602);
  const page = await tab();
  assert.equal((await page.post("/steer/answer", { id: "no such call", text: "x" })).status, 200);
  assert.equal((await page.post("/steer/other", {})).status, 404);
  assert.equal((await page.post("/steer/front", { tab: "somebody else" })).status, 410);
  assert.equal((await ask("POST", "/steer/answer", { "sec-fetch-site": "same-origin" }, "null")).status, 410);
  assert.equal((await rpc("ping")).status, 200);
});

test("it says hello as MCP wants it, and describes four tools", async (t) => {
  const { rpc, ask } = await serve(t), hello = (protocolVersion?: string) => rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "claude-code", version: "2" } });
  assert.ok(PROTOCOLS.includes("2025-11-25"));
  for (const v of PROTOCOLS) assert.equal((await hello(v)).body.result.protocolVersion, v);
  const said = await hello("2099-01-01");
  assert.equal(said.body.result.protocolVersion, PROTOCOLS[0]);
  assert.ok(said.headers["mcp-session-id"] && said.body.result.capabilities.tools && said.body.result.instructions.includes("`look`"));
  assert.match(String(said.headers["content-type"]), /^application\/json/);
  assert.equal((await ask("POST", "/mcp", {}, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status, 202);
  assert.equal((await ask("DELETE", "/mcp", { "mcp-session-id": String(said.headers["mcp-session-id"]) })).status, 200);

  const { tools } = (await rpc("tools/list")).body.result;
  assert.deepEqual(tools.map((x: Any) => x.name), ["open", "look", "change", "undo"]);
  for (const x of tools) {
    assert.ok(x.title && x.description.length > 60 && x.inputSchema.type === "object", x.name);
    assert.equal(x.annotations.openWorldHint, false);
    assert.ok(x.annotations.readOnlyHint === true || x.annotations.destructiveHint === false, x.name);
  }
  assert.deepEqual(tools.filter((x: Any) => x.annotations.readOnlyHint).map((x: Any) => x.name), ["look"]);
});

test("a call goes to the tab with the app's name and comes back with its picture", async (t) => {
  const { rpc, call, tab } = await serve(t), page = await tab(), session = String((await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "codex-mcp-client" } })).headers["mcp-session-id"]);
  const asked = call("change", { why: "a clearing", edits: '[{"do":"clearing","ahead":9,"right":0}]', picture: "false", nonsense: 1 }, { "mcp-session-id": session }), { event, data } = await page.next();
  assert.equal(event, "call");
  assert.deepEqual([data.tool, data.app, data.args], ["change", "codex-mcp-client", { why: "a clearing", edits: [{ do: "clearing", ahead: 9, right: 0 }], picture: false }]);
  await page.answer(data.id, { text: "<b>done</b>", pictures: [{ data: "QUJD", type: "image/jpeg" }, { data: "QUJD", type: "text/html" }, 7] });
  assert.deepEqual((await asked).content, [{ type: "text", text: "<b>done</b>" }, { type: "image", data: "QUJD", mimeType: "image/jpeg" }]);
  const failed = call("undo");
  await page.answer((await page.next()).data.id, { text: "There is nothing to take back.", error: true });
  assert.equal((await failed).isError, true);
});

test("a real desk behind the tab: the guide comes first, a wrong edit changes nothing, undo is the app's own", async (t) => {
  const { call, tab } = await serve(t), page = await tab();
  const words = { stone: { says: "Puts a stone down.", args: { ahead: { is: "number", least: 0, most: 50, says: "Metres ahead." } } } } as const satisfies Words;
  let there: number[] = [];
  const bench: Bench<number[]> = { page: "place", words, about: "A field.", state: () => there, with: (s, edits) => ({ state: [...s, ...edits.map((e) => Number(e.ahead))], became: edits.map((e) => ({ done: true, says: `a stone ${e.ahead} m ahead` })) }), show: async (s) => { there = s; }, tell: () => `Stones at: ${there.join(", ") || "none"}.`, picture: async () => ({ why: "this field is drawn by nobody" }), link: () => "" };
  const desk = createDesk(bench);
  void (async () => { for (;;) { const { data: { id, tool, args, app } } = await page.next(); await page.answer(id, tool === "look" ? await desk.look(args) : tool === "change" ? await desk.change(args, app) : await desk.undo(app)); } })();
  const text = async (name: string, args = {}) => (await call(name, args)).content[0].text as string;
  const first = await text("look");
  assert.ok(first.includes("stone: Puts a stone down.") && first.includes("Stones at: none.") && first.includes("(No picture: this field is drawn by nobody)"));
  assert.ok(!(await text("look")).includes("THE EDITS"));
  assert.match(await text("change", { why: "two stones", edits: [{ do: "stone", ahead: 5 }, { do: "rock" }] }), /Nothing was changed.*\n2\. there is no edit "rock"/);
  assert.deepEqual(there, []);
  assert.match(await text("change", { why: "a stone", edits: [{ do: "stone", ahead: 500 }] }), /1\. stone: a stone 50 m ahead; ahead 500 was asked for, 50 is the most/);
  assert.match(await text("undo"), /Taken back: a stone\.[^]*Stones at: none/);
  desk.did("moved a stone", []);
  assert.match(await text("undo"), /that is theirs/);
});

/** A field with stones in it. `breaks`: what it cannot show. */
const field = (breaks: (s: number[]) => boolean = () => false) => {
  const words = { stone: { says: "Puts a stone down.", args: { ahead: { is: "number", least: 0, most: 50, says: "Metres ahead." } } } } as const satisfies Words, at = { there: [] as number[] };
  const bench: Bench<number[]> = { page: "place", words, about: "A field.", state: () => at.there, with: (s, edits) => ({ state: [...s, ...edits.map((e) => Number(e.ahead)).filter((v) => v !== 13)], became: edits.map((e) => (e.ahead === 13 ? { done: false, says: "no stone lies there" } : { done: true, says: `a stone ${e.ahead} m ahead` })) }), show: async (s) => { if (breaks(s)) throw new Error("no such stone"); at.there = s; }, tell: () => `Stones at: ${at.there.join(", ") || "none"}.`, picture: async () => ({ data: "", type: "image/jpeg" }), link: (s) => `field.html?${s.join()}` };
  return { at, bench };
};
const stone = (...ahead: number[]) => ({ why: "stones", edits: ahead.map((v) => ({ do: "stone", ahead: v })) });

test("a change that is made in part says so, and one that cannot be shown leaves the page as it was, or says that it could not", async () => {
  const { at, bench } = field((s) => s.includes(7)), desk = createDesk(bench), part = await desk.change(stone(5, 13));
  assert.match(part.text, /2\. stone: NOT DONE, no stone lies there[^]*sees what was done/);
  assert.equal(desk.steps[0].why, "stones (1 of 2 not possible)");
  const no = await desk.change(stone(7));
  assert.ok(no.error && /no such stone\. The page is as it was\./.test(no.text), no.text);
  assert.deepEqual([at.there, desk.steps.length], [[5], 1]);
  const lost = createDesk(field(() => true).bench), said = await lost.change(stone(5));
  assert.ok(said.error && /could not be put back/.test(said.text) && !/is as it was\./.test(said.text), said.text);
});

test("the steps of a page are there again when its tab comes back to it, and nowhere else", async () => {
  const kept = new Map<string, string>(), box = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }), one = field(), first = createDesk(one.bench, box);
  await first.change(stone(5)); await first.change(stone(9));
  first.did("a stone kicked", [5, 9]); first.did("a stone kicked", [5, 9]);
  assert.equal(first.steps.length, 3);
  // (The same address, opened anew.)
  const two = field(); two.at.there = [5, 9];
  const again = createDesk(two.bench, box);
  assert.equal(JSON.stringify(again.steps), JSON.stringify(first.steps));
  await again.back();
  const undone = await again.undo();
  assert.ok(undone.pictures?.length === 1 && /Taken back: stones/.test(undone.text));
  assert.deepEqual([two.at.there, again.steps.length], [[5], 1]);
  assert.equal(createDesk(field().bench, box).steps.length, 0);
  kept.set("biome-steps", "{ no sense");
  assert.equal(createDesk(two.bench, box).steps.length, 0);
  assert.equal(createDesk(two.bench, () => { throw new Error("refused"); }).steps.length, 0);
});

test("the tab the person was last in gets the call, and one that leaves is not waited for", async (t) => {
  const { call, tab } = await serve(t), one = await tab("a"), two = await tab("b"), behind = await tab("c", { hidden: "1" });
  let asked = call("look");
  await two.answer((await two.next()).data.id, { text: "two" });
  assert.equal((await asked).content[0].text, "two");
  await one.post("/steer/front", {});
  asked = call("look");
  const { data } = await one.next();
  // (Not somebody else's answer.)
  await two.answer(data.id, { text: "from the wrong tab" });
  one.leave();
  const said = await asked;
  assert.ok(said.isError && /closed, or went elsewhere/.test(said.content[0].text));
  asked = call("look");
  const { data: next } = await two.next();
  await two.post("/steer/bye", {});
  assert.match((await asked).content[0].text, /The person has ended the connection/);
  assert.equal((await two.answer(next.id, { text: "too late" })).status, 410);
  asked = call("look");
  await behind.answer((await behind.next()).data.id, { text: "the last one" });
  assert.equal((await asked).content[0].text, "the last one");
});

test("work that takes too long is answered in time, and told of with the next answer", async (t) => {
  const { call, tab } = await serve(t, { wait: 250 }), page = await tab("k", { hidden: "1" }), t0 = performance.now(), said = await call("change", { why: "a hill", edits: [{ do: "hill" }] }), took = performance.now() - t0;
  assert.ok(took >= 240 && took < 6000, `${took}`);
  assert.ok(!said.isError && /still being made.*`look`/.test(said.content[0].text) && /behind another one/.test(said.content[0].text));
  await page.answer((await page.next()).data.id, { text: "1. hill: 4 m high" });
  const look = call("look");
  await page.answer((await page.next()).data.id, { text: "A valley with a hill." });
  assert.equal((await look).content[0].text, "What you asked for before is done:\n1. hill: 4 m high\n\nA valley with a hill.");
  // Too many at once: the ninth is turned away.
  const many = await Promise.all(Array.from({ length: 9 }, () => call("look")));
  assert.equal(many.filter((m) => m.isError && /enough to do/.test(m.content[0].text)).length, 1);
});

test("open without a page gives a link that carries what was asked for, and the next look waits for the person", async (t) => {
  const { call, tab, host } = await serve(t, { wait: 20_000 });
  const nobody = await call("look");
  assert.ok(nobody.isError && /No page is connected/.test(nobody.content[0].text));
  const said = await call("open", { page: "place", layout: "Tarn", wood: 7, light: "low" });
  assert.ok(!said.isError && said.content[0].text.includes(`http://${host}/grove.html?ai=1&seed=41&layout=tarn&wood=1&light=low`), said.content[0].text);
  const look = call("look");
  await new Promise((r) => setTimeout(r, 60));
  const page = await tab();
  await page.answer((await page.next()).data.id, { text: "A tarn." });
  assert.equal((await look).content[0].text, "A tarn.");
  assert.match((await call("open", { page: "place", layout: "beach" })).content[0].text, /Nothing was opened: "layout" of place is across, shore, high, tarn, stream or edge, not "beach"/);
});

test("open with a page makes that tab go there and says what is there once it is", async (t) => {
  const { call, tab } = await serve(t, { wait: 20_000 }), old = await tab("mine"), other = await tab("other");
  await old.post("/steer/front", {});
  const opened = call("open", { page: "studio", name: "silver birch" }), { event, data } = await old.next();
  assert.deepEqual([event, data.to], ["go", "studio.html#tree/Silver%20birch"]);
  old.leave();
  const come = await tab("mine", { page: "studio", hidden: "1" }), next = await come.next();
  assert.deepEqual([next.event, next.data.tool], ["call", "look"]);
  await come.answer(next.data.id, { text: "A birch.", pictures: [{ data: "QUJD", type: "image/jpeg" }] });
  const { content } = await opened;
  assert.match(content[0].text, /^The person is now in the studio, at the tree "Silver birch": http.*\n\nA birch\.$/);
  assert.equal(content[1].type, "image");
  assert.equal(other.heard.length, 0);
});

test("back goes to the page before, where the tab knows of one", async (t) => {
  const { call, tab } = await serve(t, { wait: 20_000 });
  assert.match((await call("open", { page: "back" })).content[0].text, /no page of theirs is connected/);
  const first = await tab("mine");
  assert.match((await call("open", { page: "back" })).content[0].text, /no other page before this one/);
  first.leave();
  const studio = await tab("mine&back=1", { page: "studio" });
  assert.match((await call("open", { page: "back", seed: 7 })).content[0].text, /"back" takes nothing else/);
  const opened = call("open", { page: "back" }), { event, data } = await studio.next();
  assert.deepEqual([event, data.to], ["go", "back"]);
  studio.leave();
  const place = await tab("mine&back=1");
  await place.answer((await place.next()).data.id, { text: "The place." });
  assert.equal((await opened).content[0].text, "The person is now back at the page they had before, as it was left.\n\nThe place.");
});

test("a page that does not come up in time is said to be on its way", async (t) => {
  const { call, tab } = await serve(t, { wait: 250 }), page = await tab("mine"), said = await call("open", { page: "place", seed: 7 });
  assert.equal((await page.next()).data.to, "grove.html?seed=7");
  assert.match(said.content[0].text, /has not come up yet/);
});

test("what may be asked of a new page is what the pages know", () => {
  const { place, studio } = OPENS;
  assert.deepEqual([place.args.layout.of, place.args.season.of, place.args.light.of, place.args.mountains.of, place.args.leader.of], [[...LAYOUTS], [...SEASONS], [...LIGHTS], [...MOUNTAINS], [...LEADERS]]);
  assert.deepEqual([...studio.args.kind.of], Object.keys(things));
  const to = (args: Record<string, unknown>) => { const a = addressOf(args, things, () => 5); return "why" in a ? `no: ${a.why}` : a.to; };
  assert.equal(to({ page: "place" }), "grove.html?seed=5");
  assert.equal(to({ page: "studio" }), "studio.html");
  assert.equal(to({ page: "studio", kind: "rock" }), "studio.html#rock/boulderRugged");
  assert.equal(to({ page: "studio", kind: "plant", name: "Lady fern" }), "studio.html#plant/ladyFern");
  assert.equal(to({ page: "studio", name: "quercus robur" }), "studio.html#tree/Oak");
  assert.match(to({ page: "studio", name: "Baobab" }), /^no: the studio has no "Baobab"\. It has the trees Oak, /);
  assert.match(to({ page: "studio", name: "maple" }), /^no: there are several called so: /);
  assert.match(to({ page: "studio", seed: 3 }), /^no: studio takes no "seed"/);
  assert.match(to({ page: "place", name: "Oak" }), /^no: /);
  assert.match(to({ page: "https://evil.example" }), /^no: "page" is/);
  assert.match(to({ page: "studio", name: "<img src=x>/../" }), /^no: /);
  assert.deepEqual(thingCalled(things, "silver-birch"), { kind: "tree", id: "Silver birch", name: "Silver birch" });
  assert.deepEqual(argsOf("look", { from: '{"ahead":4}', guide: "true", evil: 1 }), { from: { ahead: 4 }, guide: true });
  assert.deepEqual(argsOf("change", { edits: { do: "path" } }), { edits: [{ do: "path" }] });
  assert.deepEqual(argsOf("look", null), {});
});
