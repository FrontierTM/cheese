import { isRecord } from "@shared/validation/guards";

export const MCP_USAGE_RECENT_LIMIT = 50;
export const MCP_USAGE_MAX_NAMES = 120;

export type McpCallKind = "tool" | "resource" | "prompt";
export type McpCallStatus = "running" | "ok" | "error";

export interface McpCallEntry {
  id: number;
  kind: McpCallKind;
  name: string;
  status: McpCallStatus;
  startedAt: number;
  completedAt: number | null;
  durationMs: number | null;
  error: string | null;
}

export interface McpNameUsage {
  calls: number;
  errors: number;
  lastCalledAt: number;
  lastDurationMs: number | null;
}

export interface McpUsageSnapshot {
  /** Accepted HTTP requests handled on the MCP endpoint. */
  requests: number;
  /** Accepted requests currently executing. */
  activeRequests: number;
  /** Accepted requests that answered with an error. */
  failedRequests: number;
  /** Requests rejected by Host/Origin validation or bearer auth. */
  rejectedRequests: number;
  lastRequestAt: number | null;
  /** Tool, resource, and prompt calls started. */
  calls: number;
  activeCalls: number;
  failedCalls: number;
  lastCallAt: number | null;
  /** Cumulative per-target usage keyed `${kind}:${name}`. */
  byName: Record<string, McpNameUsage>;
  /** Newest first, bounded to MCP_USAGE_RECENT_LIMIT. */
  recent: McpCallEntry[];
}

export function createDefaultMcpUsage(): McpUsageSnapshot {
  return {
    requests: 0,
    activeRequests: 0,
    failedRequests: 0,
    rejectedRequests: 0,
    lastRequestAt: null,
    calls: 0,
    activeCalls: 0,
    failedCalls: 0,
    lastCallAt: null,
    byName: {},
    recent: [],
  };
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : fallback;
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sanitizeCallEntry(value: unknown): McpCallEntry | null {
  if (!isRecord(value)) return null;
  const id = nonNegativeInt(value.id);
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim() : null;
  if (!name) return null;
  const kind =
    value.kind === "resource" || value.kind === "prompt" || value.kind === "tool"
      ? value.kind
      : "tool";
  const status =
    value.status === "running" || value.status === "error" || value.status === "ok"
      ? value.status
      : "ok";
  const startedAt = nonNegativeInt(value.startedAt);
  const completedAt = finiteNumberOrNull(value.completedAt);
  const durationMs = finiteNumberOrNull(value.durationMs);
  const error = typeof value.error === "string" && value.error ? value.error.slice(0, 300) : null;
  return {
    id,
    kind,
    name: name.slice(0, 160),
    status,
    startedAt,
    completedAt,
    durationMs: durationMs === null ? null : Math.max(0, durationMs),
    error,
  };
}

function sanitizeNameUsage(value: unknown): McpNameUsage | null {
  if (!isRecord(value)) return null;
  const lastDurationMs = finiteNumberOrNull(value.lastDurationMs);
  return {
    calls: nonNegativeInt(value.calls),
    errors: nonNegativeInt(value.errors),
    lastCalledAt: nonNegativeInt(value.lastCalledAt),
    lastDurationMs: lastDurationMs === null ? null : Math.max(0, lastDurationMs),
  };
}

/** Sanitize a live MCP usage snapshot received from main. */
export function sanitizeMcpUsage(value: unknown): McpUsageSnapshot {
  if (!isRecord(value)) return createDefaultMcpUsage();
  const byName: Record<string, McpNameUsage> = {};
  if (isRecord(value.byName)) {
    let count = 0;
    for (const [key, entry] of Object.entries(value.byName)) {
      if (count >= MCP_USAGE_MAX_NAMES) break;
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (!key.trim()) continue;
      const sanitized = sanitizeNameUsage(entry);
      if (!sanitized) continue;
      byName[key.slice(0, 180)] = sanitized;
      count += 1;
    }
  }
  const recent = Array.isArray(value.recent)
    ? value.recent
        .slice(0, MCP_USAGE_RECENT_LIMIT)
        .map(sanitizeCallEntry)
        .filter((entry): entry is McpCallEntry => entry !== null)
    : [];
  return {
    requests: nonNegativeInt(value.requests),
    activeRequests: nonNegativeInt(value.activeRequests),
    failedRequests: nonNegativeInt(value.failedRequests),
    rejectedRequests: nonNegativeInt(value.rejectedRequests),
    lastRequestAt: finiteNumberOrNull(value.lastRequestAt),
    calls: nonNegativeInt(value.calls),
    activeCalls: nonNegativeInt(value.activeCalls),
    failedCalls: nonNegativeInt(value.failedCalls),
    lastCallAt: finiteNumberOrNull(value.lastCallAt),
    byName,
    recent,
  };
}
