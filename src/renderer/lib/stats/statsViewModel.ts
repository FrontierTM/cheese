import { formatClock, formatCount, formatDuration } from "@/renderer/lib/text/format";
import { filterPacketGroups } from "./statsGroups";
import type { CaptureStats } from "./statsTypes";

/** Build a search query term matching one packet type by name. */
export function packetQueryTerm(name: string): string {
  return /[\s()"]/.test(name) ? `packet:${JSON.stringify(name)}` : `packet:${name}`;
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

export function buildStatsScopeSummary(stats: CaptureStats): StatsScopeSummary {
  const versionLabel =
    stats.versions.length === 0
      ? "No version"
      : stats.versions.length === 1
        ? `Java ${stats.versions[0]}`
        : `${stats.versions.length} Java versions`;
  const scopeLabel = "Capture";
  const windowText =
    stats.firstTimestamp !== null && stats.lastTimestamp !== null
      ? `${formatClock(stats.firstTimestamp).slice(0, 8)} → ${formatClock(stats.lastTimestamp).slice(0, 8)}`
      : null;
  const summaryLine = [
    versionLabel,
    `${formatCount(stats.totalPackets)} ${stats.totalPackets === 1 ? "packet" : "packets"}`,
    `${formatDuration(stats.durationMs)} window`,
    windowText,
  ]
    .filter(Boolean)
    .join(" · ");
  return { versionLabel, scopeLabel, windowText, summaryLine };
}
