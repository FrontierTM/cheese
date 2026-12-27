import type {
  HiddenPacketTypes,
  PacketDirection,
  PacketSearchResult,
  PacketSummary,
} from "@shared/contracts/models";
import { isPacketHidden } from "@shared/filters/hiddenPackets";
import { evaluateSummaryQuery, type ParsedSearchQuery } from "@shared/search";

export type DirectionFilter = PacketDirection | "all";

export interface MonitorFilters {
  direction: DirectionFilter;
  query: string;
}

export const DEFAULT_MONITOR_FILTERS: MonitorFilters = {
  direction: "all",
  query: "",
};

export function sortNewestFirst(packets: readonly PacketSummary[]): PacketSummary[] {
  return [...packets].sort((left, right) => right.timestamp - left.timestamp || right.id - left.id);
}

function dedupeById(packets: readonly PacketSummary[]): PacketSummary[] {
  const byId = new Map<number, PacketSummary>();
  for (const packet of packets) byId.set(packet.id, packet);
  return [...byId.values()];
}

/** Deduplicate and sort newest first (used for bootstrap snapshots). */
export function normalizePackets(packets: readonly PacketSummary[]): PacketSummary[] {
  return sortNewestFirst(dedupeById(packets));
}

export interface MergePacketsResult {
  packets: PacketSummary[];
  generation: number;
  /** True when the batch belongs to a newer capture generation than we knew. */
  reset: boolean;
}

/**
 * Fold a `packetsAdded` batch into the local capture list, newest first.
 * Duplicate ids are ignored and stale generations (older than the current
 * capture) are dropped.
 */
export function mergeIncomingPackets(
  current: PacketSummary[],
  currentGeneration: number,
  incoming: readonly PacketSummary[],
  incomingGeneration: number,
): MergePacketsResult {
  if (incomingGeneration < currentGeneration) {
    return { packets: current, generation: currentGeneration, reset: false };
  }

  if (incomingGeneration > currentGeneration) {
    return {
      packets: sortNewestFirst(dedupeById(incoming)),
      generation: incomingGeneration,
      reset: true,
    };
  }

  if (incoming.length === 0) {
    return { packets: current, generation: currentGeneration, reset: false };
  }

  const existingIds = new Set(current.map((packet) => packet.id));
  const fresh = incoming.filter((packet) => !existingIds.has(packet.id));
  if (fresh.length === 0) {
    return { packets: current, generation: currentGeneration, reset: false };
  }

  return {
    packets: sortNewestFirst([...fresh, ...current]),
    generation: currentGeneration,
    reset: false,
  };
}

export interface PacketQueryFilter {
  direction: DirectionFilter;
  /** Applied, parsed search query (the last query without blocking errors). */
  parsed: ParsedSearchQuery;
  /** Main-process content results keyed by packet id when the query needs payload content. */
  contentResults?: Record<number, PacketSearchResult> | null;
  /** View-only hidden packet types keyed by version; never changes capture data. */
  hiddenPacketTypes?: HiddenPacketTypes | null;
  /** Include packets hidden by packet type (used for hidden counts and Show all). */
  includeHidden?: boolean;
}

/**
 * Filter captured packets by direction and the applied search query. Metadata
 * queries evaluate instantly in the renderer; content queries intersect with
 * the ids returned by the main-process search. View-only hidden packet types
 * are excluded unless `includeHidden` is set.
 */
export function filterPackets(
  packets: readonly PacketSummary[],
  filter: PacketQueryFilter,
): PacketSummary[] {
  const { direction, parsed, contentResults, hiddenPacketTypes, includeHidden } = filter;
  return packets.filter((packet) => {
    if (direction !== "all" && packet.direction !== direction) return false;
    if (parsed.requiresContent) {
      if (contentResults == null || contentResults[packet.id] === undefined) return false;
    } else if (parsed.ast && !evaluateSummaryQuery(parsed, packet)) {
      return false;
    }
    return includeHidden || !hiddenPacketTypes || !isPacketHidden(packet, hiddenPacketTypes);
  });
}

/**
 * Apply direction/search filters once, then split matches into visible and
 * view-only hidden rows so Monitor can show the hidden count and empty state.
 */
export function splitFilteredPackets(
  packets: readonly PacketSummary[],
  filter: PacketQueryFilter,
): { visible: PacketSummary[]; hidden: PacketSummary[] } {
  const matched = filterPackets(packets, {
    direction: filter.direction,
    parsed: filter.parsed,
    contentResults: filter.contentResults,
    includeHidden: true,
  });
  if (!filter.hiddenPacketTypes) return { visible: matched, hidden: [] };
  const visible: PacketSummary[] = [];
  const hidden: PacketSummary[] = [];
  for (const packet of matched) {
    if (isPacketHidden(packet, filter.hiddenPacketTypes)) hidden.push(packet);
    else visible.push(packet);
  }
  return { visible, hidden };
}
