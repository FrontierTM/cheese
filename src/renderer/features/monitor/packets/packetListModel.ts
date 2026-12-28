import type {
  FilterColor,
  FilterMatchResult,
  FilterRule,
  PacketSummary,
} from "@shared/contracts/models";
import type { InterceptQueueItem } from "@shared/intercept";

export const ROW_HEIGHT = 44;
export const ROW_ID_PREFIX = "packet-row-";
export const INTERCEPT_ROW_ID_PREFIX = "intercept-row-";
export const LIST_GRID = "grid grid-cols-[46px_minmax(0,1fr)_68px_98px_28px] items-center";

export interface RowHighlight {
  color: FilterColor;
  names: string[];
}

/** One Monitor list row: held intercept traffic pinned above captured packets. */
export type MonitorListEntry =
  | { kind: "intercept"; key: string; item: InterceptQueueItem }
  | { kind: "packet"; key: string; packet: PacketSummary };

/**
 * Build Monitor rows with the intercept queue pinned above captured traffic.
 * Held rows keep arrival order (paused head first) and bypass search/hidden
 * filters so a paused packet can never be hidden while it blocks the session.
 */
export function buildMonitorListEntries(
  queue: readonly InterceptQueueItem[],
  visiblePackets: readonly PacketSummary[],
): MonitorListEntry[] {
  return [
    ...queue.map(
      (item): MonitorListEntry => ({
        kind: "intercept",
        key: `intercept:${item.id}`,
        item,
      }),
    ),
    ...visiblePackets.map(
      (packet): MonitorListEntry => ({
        kind: "packet",
        key: `packet:${packet.id}`,
        packet,
      }),
    ),
  ];
}

export function buildHighlightMap(
  rules: readonly FilterRule[],
  results: readonly FilterMatchResult[],
): Map<number, RowHighlight> {
  const map = new Map<number, RowHighlight>();
  if (rules.length === 0 || results.length === 0) return map;
  const byRule = new Map(results.map((entry) => [entry.id, entry]));
  for (const rule of rules) {
    if (!rule.enabled || !rule.actions.highlight) continue;
    const result = byRule.get(rule.id);
    if (!result) continue;
    for (const id of result.packetIds) {
      const existing = map.get(id);
      if (existing) {
        if (!existing.names.includes(rule.name)) existing.names.push(rule.name);
      } else {
        map.set(id, { color: rule.color, names: [rule.name] });
      }
    }
  }
  return map;
}
