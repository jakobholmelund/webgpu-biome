// Biome Studio's bridge keeps an ordered command log apart from its settings, so an open lab tab and a
// freshly reloaded one end with the same stand, and a repeated command is applied once
// (PROJECT_REVIEW.md, "Biome Studio reloads"). The tabs here are real sandboxes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type BridgePayload, type BridgeView, createBridgeState, createLabReplayer } from "../lab/bridge-state.ts";
import {
  BIOME_ECOLOGY_SPECS,
  type BiomeSandbox,
  type BiomeSandboxSnapshot,
  type SandboxCommand,
  applySandboxCommand,
  createBiomeSandbox,
  solveRecipeBiome,
} from "../src/index.ts";

const solve = solveRecipeBiome(BIOME_ECOLOGY_SPECS.woodlandMeadow, { side: 80, seed: 1337 });
const freshSandbox = (): BiomeSandbox =>
  createBiomeSandbox({ baseSubstrate: solve.grid, rules: BIOME_ECOLOGY_SPECS.woodlandMeadow.rules, initialSolved: solve.solved, seed: 1337 });

/** A lab tab: its sandbox, and the replayer the lab uses to apply what the bridge sends. */
function tab() {
  const sandbox = freshSandbox();
  let commandsApplied = 0;
  const replayer = createLabReplayer({
    applySettings: async () => {},
    applyCommand: async (command: BridgePayload) => {
      commandsApplied++;
      if (command.importSnapshot) sandbox.importSnapshot(command.importSnapshot as BiomeSandboxSnapshot);
      for (const act of (command.sandboxActions as SandboxCommand[] | undefined) ?? []) applySandboxCommand(sandbox, act);
    },
    importSnapshot: async (snapshot) => {
      sandbox.importSnapshot(snapshot as BiomeSandboxSnapshot);
    },
  });
  return { sandbox, replayer, commandsApplied: () => commandsApplied };
}

const viaJson = (view: BridgeView): BridgeView => JSON.parse(JSON.stringify(view));
const plant = (x: number, z: number): BridgePayload => ({ sandboxActions: [{ action: "plantTree", x, z, species: "Oak", stage: "young" }] });

test("two successive plantings give the same stand in an open tab and a reloaded tab", async () => {
  const bridge = createBridgeState();
  const open = tab();
  const base = solve.solved.treeCount;

  for (const p of [{ recipe: "woodlandMeadow", view: "vista" }, plant(4, 30), plant(-26, 30)]) {
    const { message } = bridge.push(p);
    await open.replayer.receive(message!);
  }
  assert.equal(open.sandbox.solved.treeCount, base + 2);

  const reloaded = tab();
  await reloaded.replayer.catchUp(viaJson(bridge.view()));
  assert.equal(reloaded.sandbox.solved.treeCount, base + 2, "the reloaded tab replays both plantings, not only the last");
  assert.deepEqual(reloaded.sandbox.solved.trees, open.sandbox.solved.trees);
  assert.deepEqual(reloaded.sandbox.solved.grassMap.ids, open.sandbox.solved.grassMap.ids);
  assert.equal(bridge.view().settings.view, "vista", "settings still merge");
});

test("a reloaded tab imports the latest snapshot and replays only later commands", async () => {
  const bridge = createBridgeState();
  const open = tab();
  await open.replayer.receive(bridge.push({ recipe: "woodlandMeadow" }).message!);
  await open.replayer.receive(bridge.push(plant(4, 30)).message!);
  // The open tab reports its stand after the first planting.
  assert.equal(bridge.snapshot({ seq: open.replayer.appliedSeq, recipe: "woodlandMeadow", snapshot: open.sandbox.exportSnapshot("woodlandMeadow") }), true);
  await open.replayer.receive(bridge.push(plant(-26, 30)).message!);

  const view = viaJson(bridge.view());
  assert.equal(view.commands.length, 1, "the log keeps only what the snapshot does not reflect");
  const reloaded = tab();
  await reloaded.replayer.catchUp(view);
  assert.equal(reloaded.commandsApplied(), 1);
  assert.deepEqual(reloaded.sandbox.solved.trees, open.sandbox.solved.trees);
  assert.deepEqual(reloaded.sandbox.solved.treeLeans, open.sandbox.solved.treeLeans);
  assert.deepEqual(reloaded.sandbox.solved.grassMap.ids, open.sandbox.solved.grassMap.ids);
  // A stale report (older than the snapshot kept) changes nothing.
  assert.equal(bridge.snapshot({ seq: 1, recipe: "woodlandMeadow", snapshot: null }), false);
});

test("a repeated command is applied once", async () => {
  const bridge = createBridgeState();
  const open = tab();
  const base = solve.solved.treeCount;
  const first = bridge.push({ ...plant(4, 30), commandId: "plant-1" });
  const again = bridge.push({ ...plant(4, 30), commandId: "plant-1" });
  assert.equal(again.duplicate, true);
  assert.equal(again.seq, first.seq);
  assert.equal(again.message, null, "nothing is sent to tabs for a repeat");
  // The same message delivered twice to a tab (a retry, or a push and a catch-up crossing) applies once.
  await open.replayer.receive(first.message!);
  await open.replayer.receive(first.message!);
  await open.replayer.catchUp(viaJson(bridge.view()));
  assert.equal(open.sandbox.solved.treeCount, base + 1);
  assert.equal(bridge.view().commands.length, 1);
});

test("choosing another recipe starts a new command log", () => {
  const bridge = createBridgeState();
  bridge.push({ recipe: "woodlandMeadow" });
  bridge.push(plant(4, 30));
  bridge.push({ recipe: "palmLagoon" });
  const view = bridge.view();
  assert.equal(view.commands.length, 0);
  assert.equal(view.snapshot, null);
  assert.equal(view.settings.recipe, "palmLagoon");
});

test("the Biome Studio MCP server pushes only to a lab that says it is webgpu-biome", async () => {
  const { createBiomeStudio } = await import("../mcp/studio.ts");
  // The grass lab answers first, on a port the biome client also tries: the review's misrouting case.
  const labs: Record<string, { project: string; pushes: unknown[] }> = {
    "http://localhost:5174": { project: "webgpu-grass", pushes: [] },
    "http://localhost:5175": { project: "webgpu-biome", pushes: [] },
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const lab = labs[url.origin];
    if (!lab) throw new Error(`connection refused: ${url.origin}`);
    if (url.pathname === "/__mcp/status") return new Response(JSON.stringify({ ok: true, project: lab.project, seq: 0 }));
    if (url.pathname === "/__mcp/push") {
      lab.pushes.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true, seq: lab.pushes.length }));
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const server = createBiomeStudio({ labUrls: ["http://localhost:5174", "http://localhost:5175"], fetchImpl });
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "update_biome_lab", arguments: { recipe: "palmLagoon" } },
  });
  assert.ok(!(res?.result as { isError?: boolean }).isError, JSON.stringify(res));
  assert.equal(labs["http://localhost:5174"].pushes.length, 0, "nothing reaches the grass lab");
  assert.equal(labs["http://localhost:5175"].pushes.length, 1);

  // With only the grass lab running, the tool reports that no biome lab answered.
  delete labs["http://localhost:5175"];
  const missing = await server.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "update_biome_lab", arguments: { recipe: "woodlandMeadow" } },
  });
  assert.equal(labs["http://localhost:5174"].pushes.length, 0);
  assert.match(JSON.stringify(missing), /serves webgpu-grass, not webgpu-biome/);
});
