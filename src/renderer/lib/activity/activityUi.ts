import type { BotActivityKind, BotLifecycleState } from "@shared/contracts/bots";
import type { McpCallEntry, McpCallKind, McpUsageSnapshot } from "@shared/mcp/usage";

export interface BotStatePresentation {
  label: string;
  dot: string;
  text: string;
}

export function botStatePresentation(state: BotLifecycleState): BotStatePresentation {
  switch (state) {
    case "connecting":
      return { label: "Connecting", dot: "bg-amber-400", text: "text-amber-200" };
    case "spawning":
      return { label: "Logging in", dot: "bg-amber-400", text: "text-amber-200" };
    case "ready":
      return { label: "Ready", dot: "bg-mint", text: "text-mint" };
    case "error":
      return { label: "Error", dot: "bg-rose-400", text: "text-rose-300" };
    default:
      return { label: "Disconnected", dot: "bg-cream-faint", text: "text-cream-dim" };
  }
}

export function mcpCallKindLabel(kind: McpCallKind): string {
  if (kind === "resource") return "Resource";
  if (kind === "prompt") return "Prompt";
  return "Tool";
}

export function botActivityKindLabel(kind: BotActivityKind): string {
  switch (kind) {
    case "launch":
      return "Launch";
    case "state":
      return "State";
    case "render":
      return "Render";
    case "disconnect":
      return "Disconnect";
    case "error":
      return "Error";
    default:
      return "Action";
  }
}

export function activeMcpCall(usage: McpUsageSnapshot): McpCallEntry | null {
  return usage.recent.find((entry) => entry.status === "running") ?? null;
}

export interface McpNameUsageRow {
  key: string;
  kind: McpCallKind;
  name: string;
  calls: number;
  errors: number;
  lastCalledAt: number;
  lastDurationMs: number | null;
}

/** Most-called MCP targets, highest call count first. */
export function topMcpNames(usage: McpUsageSnapshot, limit = 4): McpNameUsageRow[] {
  const rows: McpNameUsageRow[] = [];
  for (const [key, value] of Object.entries(usage.byName)) {
    const separator = key.indexOf(":");
    if (separator <= 0) continue;
    const kind = key.slice(0, separator);
    if (kind !== "tool" && kind !== "resource" && kind !== "prompt") continue;
    rows.push({
      key,
      kind,
      name: key.slice(separator + 1),
      calls: value.calls,
      errors: value.errors,
      lastCalledAt: value.lastCalledAt,
      lastDurationMs: value.lastDurationMs,
    });
  }
  rows.sort((left, right) => right.calls - left.calls || right.lastCalledAt - left.lastCalledAt);
  return rows.slice(0, limit);
}
