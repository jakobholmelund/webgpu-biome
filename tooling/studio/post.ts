// The studio transport's MCP half: send a push or a capture to the first lab, among `labUrls`, whose bridge
// says it serves `project`. Pure Web APIs, so an MCP studio stays free of `node:*` imports.

export type LabAnswer = { url: string; data: Record<string, unknown> } | { error: string };

export async function postToLab(
  project: string,
  labUrls: readonly string[],
  fetchImpl: typeof fetch,
  endpoint: "/__mcp/push" | "/__mcp/capture",
  body: Record<string, unknown>,
  startHint: string,
): Promise<LabAnswer> {
  const errors: string[] = [];
  for (const base of labUrls) {
    const clean = base.replace(/\/+$/, "");
    try {
      const status = await fetchImpl(`${clean}/__mcp/status`, { method: "GET" });
      const named = status.ok ? ((await status.json()) as { project?: unknown }).project : undefined;
      if (named !== project) {
        errors.push(`${clean}: ${status.ok ? `serves ${typeof named === "string" ? named : "an unnamed project"}, not ${project}` : `HTTP ${status.status}`}`);
        continue;
      }
      const res = await fetchImpl(`${clean}${endpoint}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        errors.push(`${clean}: ${typeof data.error === "string" ? data.error : `HTTP ${res.status}`}`);
        continue;
      }
      return { url: clean, data };
    } catch (e) {
      errors.push(`${clean}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { error: `Could not reach the ${project} lab (${errors.join("; ")}). ${startHint}` };
}
