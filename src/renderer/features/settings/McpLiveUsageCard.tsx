import type { McpCallEntry } from "@shared/mcp/usage";
import { Check, CircleAlert } from "lucide-react";
import { Spinner } from "@/renderer/components/ui/feedback/Spinner";
import { PanelHeader } from "@/renderer/components/ui/layout/Card";
import { STATS_CARD } from "@/renderer/features/monitor/stats/StatsUi";
import { mcpCallKindLabel, topMcpNames } from "@/renderer/lib/activity/activityUi";
import { useNow } from "@/renderer/lib/hooks/useNow";
import {
  formatClock,
  formatCount,
  formatDuration,
  formatRelativeTime,
} from "@/renderer/lib/text/format";
import { cn } from "@/renderer/lib/ui/cn";
import { useAppStore } from "@/renderer/store/appStore";

function McpCallRow({ entry, now }: { entry: McpCallEntry; now: number }) {
  const running = entry.status === "running";
  const duration =
    entry.durationMs !== null
      ? formatDuration(entry.durationMs)
      : running
        ? formatDuration(Math.max(0, now - entry.startedAt))
        : "—";
  return (
    <li className="flex items-start gap-2.5 px-4 py-2">
      <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
        {running ? (
          <Spinner className="size-3.5 text-mint" />
        ) : entry.status === "error" ? (
          <CircleAlert className="size-3.5 text-rose-300" aria-hidden="true" />
        ) : (
          <Check className="size-3.5 text-mint" aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="rounded border border-line bg-surface-2 px-1.5 py-0.5 text-micro font-medium leading-none text-cream-dim">
            {mcpCallKindLabel(entry.kind)}
          </span>
          <span
            className={cn(
              "min-w-0 truncate font-mono text-label",
              running ? "text-mint" : "text-cream",
            )}
            title={entry.name}
          >
            {entry.name}
          </span>
          <span
            className={cn(
              "text-caption",
              running
                ? "text-mint"
                : entry.status === "error"
                  ? "text-rose-300"
                  : "text-cream-faint",
            )}
          >
            {running ? `running · ${duration}` : duration}
          </span>
        </span>
        {entry.error ? (
          <span className="mt-0.5 block truncate text-caption text-rose-300" title={entry.error}>
            {entry.error}
          </span>
        ) : null}
      </span>
      <span
        className="mt-0.5 shrink-0 font-mono text-caption tabular-nums text-cream-faint"
        title={formatClock(entry.startedAt)}
      >
        {formatRelativeTime(entry.startedAt, now)}
      </span>
    </li>
  );
}

function UsageMetric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="min-w-0 bg-surface p-3">
      <p className="text-caption text-cream-faint">{label}</p>
      <p className="mt-1 font-mono text-title font-semibold tabular-nums text-cream">{value}</p>
      <p className="mt-0.5 truncate text-caption text-cream-faint" title={note}>
        {note}
      </p>
    </div>
  );
}

/** Live MCP server traffic: requests, call counts, recent calls, and most-used tools. */
export function McpLiveUsageCard() {
  const mcpStatus = useAppStore((state) => state.mcpStatus);
  const usage = useAppStore((state) => state.mcpUsage);
  const now = useNow();
  const running = mcpStatus.status === "listening";
  const lastAt = Math.max(usage.lastCallAt ?? 0, usage.lastRequestAt ?? 0);
  const topNames = topMcpNames(usage, 5);
  const activeNote =
    usage.activeCalls > 0
      ? `${formatCount(usage.activeCalls)} running · ${formatCount(usage.failedCalls)} failed`
      : usage.calls > 0
        ? `${formatCount(usage.failedCalls)} failed`
        : "Waiting for a client call";
  const requestNote =
    usage.activeRequests > 0
      ? `${formatCount(usage.activeRequests)} active · ${formatCount(usage.rejectedRequests)} rejected`
      : usage.requests > 0
        ? `${formatCount(usage.rejectedRequests)} rejected`
        : "No requests yet";

  return (
    <section aria-label="MCP live usage" className={cn(STATS_CARD, "flex min-w-0 flex-col")}>
      <PanelHeader
        title="MCP live usage"
        badge={
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-caption font-medium",
              running
                ? "text-mint"
                : mcpStatus.status === "error"
                  ? "text-rose-300"
                  : "text-cream-faint",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 rounded-full",
                running
                  ? "bg-mint"
                  : mcpStatus.status === "error"
                    ? "bg-rose-300"
                    : "bg-cream-faint",
              )}
            />
            {running ? "Live" : mcpStatus.status === "error" ? "Error" : "Stopped"}
          </span>
        }
        description="HTTP requests and tool, resource, and prompt calls from MCP clients. Updates as calls start and finish."
      />

      <div className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-4">
        <UsageMetric label="Calls" value={formatCount(usage.calls)} note={activeNote} />
        <UsageMetric label="Requests" value={formatCount(usage.requests)} note={requestNote} />
        <UsageMetric
          label="Failed calls"
          value={formatCount(usage.failedCalls)}
          note={`${formatCount(usage.failedRequests)} HTTP failures`}
        />
        <UsageMetric
          label="Last activity"
          value={lastAt > 0 ? formatRelativeTime(lastAt, now) : "—"}
          note={lastAt > 0 ? formatClock(lastAt).slice(0, 8) : "No activity yet"}
        />
      </div>

      {topNames.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-2.5">
          <span className="mr-1 text-caption text-cream-faint">Most used</span>
          {topNames.map((row) => (
            <span
              key={row.key}
              title={`${mcpCallKindLabel(row.kind)} ${row.name}: ${formatCount(row.calls)} ${
                row.calls === 1 ? "call" : "calls"
              }${row.errors > 0 ? `, ${formatCount(row.errors)} failed` : ""}`}
              className="inline-flex min-w-0 items-center gap-1.5 rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-caption leading-none"
            >
              <span className={cn("truncate", row.errors > 0 ? "text-rose-300" : "text-cream-dim")}>
                {row.name}
              </span>
              <span className="shrink-0 tabular-nums text-cream-faint">
                {formatCount(row.calls)}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
          <h4 className="text-label font-medium text-cream-dim">Recent calls</h4>
          <span className="font-mono text-caption tabular-nums text-cream-faint">
            {usage.recent.length === 0 ? "0" : `${usage.recent.length} shown`}
          </span>
        </div>
        {usage.recent.length === 0 ? (
          <div className="px-4 pb-4 pt-1">
            <p className="font-minecraft text-body leading-relaxed text-cream-dim">
              No MCP calls yet.
            </p>
            <p className="mt-1 max-w-[440px] font-minecraft text-label leading-relaxed text-cream-faint">
              Call a tool, read a resource, or fetch a prompt from an MCP client while the server
              listens and it will appear here live.
            </p>
          </div>
        ) : (
          <ul
            aria-label="Recent MCP calls"
            className="max-h-[260px] divide-y divide-line/70 overflow-y-auto border-t border-line"
          >
            {usage.recent.map((entry) => (
              <McpCallRow key={entry.id} entry={entry} now={now} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
