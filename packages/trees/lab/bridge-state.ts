// Accumulated MCP session state for the tree lab bridge (custom species, scan looks, and scene fields).
// Kept pure TypeScript with zero imports so vite.config.ts and Node tests can share it without @types/node.

export function createTreeBridgeState() {
  let seq = 0;
  const sessionSpecies = new Map<string, Record<string, unknown>>();
  const sessionScanLooks: Record<string, unknown> = {};
  let latestScene: Record<string, unknown> | null = null;

  const snapshotState = () => {
    const upsertSpecies = [...sessionSpecies.values()];
    const hasLooks = Object.keys(sessionScanLooks).length > 0;
    if (!latestScene && upsertSpecies.length === 0 && !hasLooks) return null;
    return {
      ...(latestScene ?? {}),
      ...(upsertSpecies.length > 0 ? { upsertSpecies } : {}),
      ...(hasLooks ? { scanLooks: { ...sessionScanLooks } } : {}),
    };
  };

  return {
    status: () => ({ seq, customSpecies: sessionSpecies.size }),
    view: () => ({ seq, state: snapshotState() }),
    push(payload: Record<string, unknown>) {
      if (Array.isArray(payload.upsertSpecies)) {
        for (const sp of payload.upsertSpecies) {
          if (typeof sp === "object" && sp !== null && typeof (sp as { name?: unknown }).name === "string") {
            sessionSpecies.set((sp as { name: string }).name, sp as Record<string, unknown>);
          }
        }
      }
      if (typeof payload.scanLooks === "object" && payload.scanLooks !== null && !Array.isArray(payload.scanLooks)) {
        Object.assign(sessionScanLooks, payload.scanLooks);
      }
      const rest = { ...payload };
      delete rest.upsertSpecies;
      delete rest.scanLooks;
      if (Object.keys(rest).length > 0) latestScene = { ...(latestScene ?? {}), ...rest };
      seq++;
      return { seq, broadcast: { seq, payload } };
    },
  };
}
