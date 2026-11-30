// What the Biome Studio bridge keeps between pushes, and how a lab tab catches up with it.
//
// A push carries durable settings (recipe, view, climate, look, ...) and may carry one-time commands
// (`sandboxActions`, `importSnapshot`). Settings merge; commands are kept in order, each with its own
// sequence number, so an open tab and a freshly reloaded tab end with the same stand. A tab reports a
// snapshot of its stand with the last sequence number it reflects; a reloaded tab imports that and
// replays only later commands. A command sent twice with the same `commandId` is kept once.
//
// Pure data, no imports: the Vite bridge (vite.config.ts), the lab (main.ts), and tests share it.

/** The keys of a push that are one-time commands, not settings. */
export const COMMAND_KEYS = ["sandboxActions", "importSnapshot"] as const;

export type BridgePayload = Record<string, unknown>;

export interface BridgeCommand {
  seq: number;
  /** Only the command keys of the push that made it (`sandboxActions`, `importSnapshot`). */
  payload: BridgePayload;
}

export interface BridgeSnapshot {
  /** The last command sequence number the snapshot's stand reflects. */
  seq: number;
  /** The recipe it belongs to. */
  recipe: string | null;
  snapshot: unknown;
}

export interface BridgeView {
  seq: number;
  settings: BridgePayload;
  snapshot: BridgeSnapshot | null;
  /** Commands after the snapshot (all of them without one), in order. */
  commands: BridgeCommand[];
}

export interface BridgeState {
  /** Record a push. Returns its sequence number, or the earlier one for a repeated `commandId`. */
  push(payload: BridgePayload): { seq: number; duplicate: boolean; message: { seq: number; payload: BridgePayload } | null };
  /** Keep a tab's stand snapshot, and drop the commands it already reflects. Older snapshots are ignored. */
  snapshot(report: BridgeSnapshot): boolean;
  view(): BridgeView;
}

function splitPayload(payload: BridgePayload): { settings: BridgePayload; command: BridgePayload | null } {
  const settings: BridgePayload = {};
  const command: BridgePayload = {};
  let hasCommand = false;
  for (const [key, value] of Object.entries(payload)) {
    if (key === "commandId") continue;
    if ((COMMAND_KEYS as readonly string[]).includes(key)) {
      if (value !== undefined && value !== null) {
        command[key] = value;
        hasCommand = true;
      }
    } else {
      settings[key] = value;
    }
  }
  return { settings, command: hasCommand ? command : null };
}

export function createBridgeState(): BridgeState {
  let seq = 0;
  let settings: BridgePayload = {};
  let commands: BridgeCommand[] = [];
  let snap: BridgeSnapshot | null = null;
  const seen = new Map<string, number>();

  return {
    push(payload) {
      const commandId = typeof payload.commandId === "string" && payload.commandId ? payload.commandId : null;
      if (commandId !== null && seen.has(commandId)) {
        return { seq: seen.get(commandId)!, duplicate: true, message: null };
      }
      const split = splitPayload(payload);
      // A different recipe starts a different stand: what was done to the old one no longer applies.
      if (typeof split.settings.recipe === "string" && split.settings.recipe !== settings.recipe) {
        commands = [];
        snap = null;
      }
      settings = { ...settings, ...split.settings };
      seq++;
      if (split.command) commands.push({ seq, payload: split.command });
      if (commandId !== null) seen.set(commandId, seq);
      // What open tabs receive: the settings and the command of this push only, with its sequence number.
      return { seq, duplicate: false, message: { seq, payload: { ...split.settings, ...(split.command ?? {}) } } };
    },
    snapshot(report) {
      if (!Number.isInteger(report.seq) || report.seq < 0 || report.seq > seq) return false;
      if (snap && report.seq <= snap.seq) return false;
      if (typeof settings.recipe === "string" && report.recipe !== settings.recipe) return false;
      snap = { seq: report.seq, recipe: report.recipe, snapshot: report.snapshot };
      commands = commands.filter((c) => c.seq > report.seq);
      return true;
    },
    view() {
      return {
        seq,
        settings: { ...settings },
        snapshot: snap,
        commands: commands.filter((c) => !snap || c.seq > snap.seq).map((c) => ({ seq: c.seq, payload: c.payload })),
      };
    },
  };
}

/**
 * A lab tab's side: apply each command once, in order, whatever mix of live pushes and catch-up views
 * delivers it.
 */
export interface LabReplayer {
  readonly appliedSeq: number;
  /** A live push from the bridge. Applies it unless its sequence number was already applied. */
  receive(message: { seq: number; payload: BridgePayload }): Promise<boolean>;
  /** Catch up from a bridge view: import its snapshot (if newer than what was applied), then later commands. */
  catchUp(view: BridgeView): Promise<void>;
}

export function createLabReplayer(hooks: {
  applySettings(settings: BridgePayload): Promise<void>;
  applyCommand(command: BridgePayload): Promise<void>;
  importSnapshot(snapshot: unknown): Promise<void>;
}): LabReplayer {
  let applied = 0;
  // One at a time, in arrival order, so a live push never overtakes a catch-up in progress.
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.catch(() => undefined);
    return next;
  };

  return {
    get appliedSeq() {
      return applied;
    },
    receive(message) {
      return queue(async () => {
        if (message.seq <= applied) return false;
        const { settings, command } = splitPayload(message.payload);
        if (Object.keys(settings).length > 0) await hooks.applySettings(settings);
        if (command) await hooks.applyCommand(command);
        applied = message.seq;
        return true;
      });
    },
    catchUp(view) {
      return queue(async () => {
        await hooks.applySettings(view.settings);
        if (view.snapshot && view.snapshot.seq > applied) {
          await hooks.importSnapshot(view.snapshot.snapshot);
          applied = view.snapshot.seq;
        }
        for (const c of view.commands) {
          if (c.seq <= applied) continue;
          await hooks.applyCommand(c.payload);
          applied = c.seq;
        }
        applied = Math.max(applied, view.seq);
      });
    },
  };
}
