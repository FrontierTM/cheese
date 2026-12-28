import {
  createDefaultMcpUsage,
  MCP_USAGE_MAX_NAMES,
  MCP_USAGE_RECENT_LIMIT,
  type McpCallEntry,
  type McpCallKind,
  type McpNameUsage,
  type McpUsageSnapshot,
} from "@shared/mcp/usage";

export interface McpCallHandle {
  finish(status?: "ok" | "error", errorMessage?: string | null): void;
}

export interface McpRequestHandle {
  finish(status?: "ok" | "error"): void;
}

export interface McpUsageTrackerOptions {
  now?: () => number;
  onChange?: (snapshot: McpUsageSnapshot) => void;
}

function cleanError(errorMessage: string | null | undefined): string | null {
  if (!errorMessage) return null;
  const trimmed = errorMessage.trim();
  if (!trimmed) return null;
  return trimmed.length > 300 ? `${trimmed.slice(0, 297)}...` : trimmed;
}

/**
 * Bounded live telemetry for the embedded MCP server. Tracks HTTP requests,
 * rejected requests, and tool/resource/prompt calls, notifying the UI on every
 * state transition so usage updates in real time.
 */
export class McpUsageTracker {
  private readonly now: () => number;
  private readonly onChange?: (snapshot: McpUsageSnapshot) => void;
  private state: McpUsageSnapshot = createDefaultMcpUsage();
  private nextCallId = 1;
  private epoch = 0;

  constructor(options: McpUsageTrackerOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange;
  }

  snapshot(): McpUsageSnapshot {
    return structuredClone(this.state);
  }

  reset(): void {
    this.state = createDefaultMcpUsage();
    this.nextCallId = 1;
    this.epoch += 1;
    this.notify();
  }

  private notify(): void {
    this.onChange?.(this.snapshot());
  }

  beginRequest(): McpRequestHandle {
    const startedAt = this.now();
    const epoch = this.epoch;
    this.state.requests += 1;
    this.state.activeRequests += 1;
    this.state.lastRequestAt = startedAt;
    this.notify();
    let finished = false;
    return {
      finish: (status = "ok") => {
        if (finished || epoch !== this.epoch) return;
        finished = true;
        this.state.activeRequests = Math.max(0, this.state.activeRequests - 1);
        if (status === "error") this.state.failedRequests += 1;
        this.notify();
      },
    };
  }

  /** Record a request rejected before it reached the MCP handler (auth/Host/Origin). */
  recordRejectedRequest(): void {
    this.state.rejectedRequests += 1;
    this.state.lastRequestAt = this.now();
    this.notify();
  }

  beginCall(kind: McpCallKind, name: string): McpCallHandle {
    const startedAt = this.now();
    const id = this.nextCallId++;
    const epoch = this.epoch;
    const key = `${kind}:${name}`;
    const entry: McpCallEntry = {
      id,
      kind,
      name,
      status: "running",
      startedAt,
      completedAt: null,
      durationMs: null,
      error: null,
    };
    this.state.calls += 1;
    this.state.activeCalls += 1;
    this.state.lastCallAt = startedAt;
    this.state.recent.unshift(entry);
    if (this.state.recent.length > MCP_USAGE_RECENT_LIMIT) {
      this.state.recent.length = MCP_USAGE_RECENT_LIMIT;
    }
    this.trackName(key, startedAt);
    this.notify();
    let finished = false;
    return {
      finish: (status = "ok", errorMessage = null) => {
        if (finished || epoch !== this.epoch) return;
        finished = true;
        const completedAt = this.now();
        const durationMs = Math.max(0, completedAt - startedAt);
        const error = status === "error" ? cleanError(errorMessage) : null;
        const recentEntry = this.state.recent.find((item) => item.id === id);
        if (recentEntry) {
          recentEntry.status = status;
          recentEntry.completedAt = completedAt;
          recentEntry.durationMs = durationMs;
          recentEntry.error = error;
        }
        this.state.activeCalls = Math.max(0, this.state.activeCalls - 1);
        if (status === "error") this.state.failedCalls += 1;
        const nameUsage = this.state.byName[key];
        if (nameUsage) {
          if (status === "error") nameUsage.errors += 1;
          nameUsage.lastDurationMs = durationMs;
        }
        this.notify();
      },
    };
  }

  private trackName(key: string, startedAt: number): void {
    const existing = this.state.byName[key];
    if (existing) {
      existing.calls += 1;
      existing.lastCalledAt = startedAt;
      return;
    }
    const keys = Object.keys(this.state.byName);
    if (keys.length >= MCP_USAGE_MAX_NAMES) {
      // Drop the stalest entry so long-lived processes stay bounded.
      let oldestKey: string | null = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const candidate of keys) {
        const lastCalledAt = this.state.byName[candidate]?.lastCalledAt ?? 0;
        if (lastCalledAt < oldestAt) {
          oldestAt = lastCalledAt;
          oldestKey = candidate;
        }
      }
      if (oldestKey) delete this.state.byName[oldestKey];
    }
    const usage: McpNameUsage = {
      calls: 1,
      errors: 0,
      lastCalledAt: startedAt,
      lastDurationMs: null,
    };
    this.state.byName[key] = usage;
  }
}
