import type {
  FilterEvaluation,
  FilterProfile,
  FilterRule,
  PacketSummary,
} from "@shared/contracts/models";
import { formatBytes, formatCount } from "@/renderer/lib/text/format";
import type { RuleMatchStats } from "./FilterRuleCard";

export function buildRuleStats(
  evaluation: FilterEvaluation,
  packets: readonly PacketSummary[],
): Map<string, RuleMatchStats> {
  const packetById = new Map(packets.map((packet) => [packet.id, packet]));
  const stats = new Map<string, RuleMatchStats>();
  for (const result of evaluation.results) {
    let bytes = 0;
    for (const id of result.packetIds) {
      const packet = packetById.get(id);
      if (packet) bytes += packet.length;
    }
    stats.set(result.id, {
      count: result.packetIds.length,
      bytes,
      contentMatches: result.contentMatches,
    });
  }
  return stats;
}

export function hasActiveExclusionRule(filters: readonly FilterRule[]): boolean {
  return filters.some((rule) => rule.enabled && rule.actions.capture === "ignore");
}

export function buildFiltersSummaryLine(input: {
  filters: readonly FilterRule[];
  profiles: readonly FilterProfile[];
  enabledCount: number;
  evaluation: FilterEvaluation;
  showExclusionNote: boolean;
}): string {
  const { filters, profiles, enabledCount, evaluation, showExclusionNote } = input;
  const parts = [`${formatCount(filters.length)} saved`, `${formatCount(enabledCount)} enabled`];
  if (profiles.length > 0) {
    parts.push(`${formatCount(profiles.length)} ${profiles.length === 1 ? "profile" : "profiles"}`);
  }
  if (showExclusionNote) {
    parts.push(
      `${formatCount(evaluation.ignoredPackets)} ignored (${formatBytes(evaluation.ignoredBytes)})`,
    );
  }
  if (evaluation.skippedPackets > 0 || evaluation.skippedBytes > 0) {
    parts.push(
      `${formatCount(evaluation.skippedPackets)} skipped (${formatBytes(evaluation.skippedBytes)})`,
    );
  }
  return parts.join(" · ");
}
