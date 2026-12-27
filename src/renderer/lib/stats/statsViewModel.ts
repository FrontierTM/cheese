import type { SelectOption } from "@/renderer/components/ui/forms/select/selectModel";
import { formatBytes, formatClock, formatCount, formatDuration } from "@/renderer/lib/text/format";
import { filterPacketGroups } from "./statsGroups";
import type { CaptureStats } from "./statsTypes";

export type StatsScopeSelection = "all" | number;

/** Build a search query term matching one packet type by name. */
export function packetQueryTerm(name: string): string {
  return /[\s()"]/.test(name) ? `packet:${JSON.stringify(name)}` : `packet:${name}`;
}

/** Fall back to all sessions when the selected session disappeared. */
export function resolveStatsScope(
  scope: StatsScopeSelection,
  stats: CaptureStats,
): StatsScopeSelection {
  if (scope === "all") return "all";
  return stats.sessions.some((session) => session.sessionId === scope) ? scope : "all";
}

/** Count packet-type rows matching the current filter, or null when unfiltered. */
export function buildStatsTableSummary(
  stats: CaptureStats,
  trimmedQuery: string,
): { matches: number; total: number } | null {
  if (!trimmedQuery) return null;
  const matches =
    filterPacketGroups(stats.incoming.groups, trimmedQuery).length +
    filterPacketGroups(stats.outgoing.groups, trimmedQuery).length;
  return {
    matches,
    total: stats.incoming.groups.length + stats.outgoing.groups.length,
  };
}

export interface StatsScopeSummary {
  versionLabel: string;
  scopeLabel: string;
  windowText: string | null;
  summaryLine: string;
}

export function buildStatsScopeSummary(
  stats: CaptureStats,
  activeScope: StatsScopeSelection,
): StatsScopeSummary {
  const versions = [...new Set(stats.sessions.map((session) => session.version))];
  const versionLabel =
    versions.length === 0
      ? "No version"
      : versions.length === 1
        ? `Java ${versions[0]}`
        : `${versions.length} Java versions`;
  const scopeLabel = activeScope === "all" ? "All sessions" : `Session ${activeScope}`;
  const windowText =
    stats.firstTimestamp !== null && stats.lastTimestamp !== null
      ? `${formatClock(stats.firstTimestamp).slice(0, 8)} → ${formatClock(stats.lastTimestamp).slice(0, 8)}`
      : null;
  const summaryLine = [
    activeScope === "all" ? null : scopeLabel,
    versionLabel,
    `${formatCount(stats.sessions.length)} ${stats.sessions.length === 1 ? "session" : "sessions"}`,
    `${formatDuration(stats.durationMs)} window`,
    windowText,
  ]
    .filter(Boolean)
    .join(" · ");
  return { versionLabel, scopeLabel, windowText, summaryLine };
}

/** Session scope options for the Stats scope selector. */
export function buildStatsScopeOptions(allStats: CaptureStats): SelectOption[] {
  return [
    {
      value: "all",
      label: `All sessions (${formatCount(allStats.sessions.length)})`,
      description: `Entire capture · ${formatBytes(allStats.totalBytes)}`,
    },
    ...allStats.sessions.map((session) => ({
      value: String(session.sessionId),
      label: `Session ${session.sessionId} · ${formatCount(session.packets)} pkts`,
      description: `Java ${session.version} · ${formatBytes(session.bytes)} · ${formatDuration(session.durationMs)}`,
      keywords: [String(session.sessionId), session.version],
    })),
  ];
}
