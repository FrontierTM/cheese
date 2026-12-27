import type { PacketSummary } from "@shared/contracts/models";
import { STATE_META } from "@/renderer/lib/packets/protocol";
import type { SearchSuggestion } from "@/renderer/lib/search/searchUi";
import { formatPacketId } from "@/renderer/lib/text/format";

export interface CaptureFacets {
  packetNames: string[];
  packetIds: string[];
  states: string[];
  sessions: number[];
  versions: string[];
  channels: string[];
}

const facetsCache = new WeakMap<readonly PacketSummary[], CaptureFacets>();

export function captureFacets(packets: readonly PacketSummary[]): CaptureFacets {
  const cached = facetsCache.get(packets);
  if (cached) return cached;
  const nameCounts = new Map<string, number>();
  const channelCounts = new Map<string, number>();
  const ids = new Set<number>();
  const states = new Set<string>();
  const sessions = new Set<number>();
  const versions = new Set<string>();
  for (const packet of packets) {
    nameCounts.set(packet.name, (nameCounts.get(packet.name) ?? 0) + 1);
    if (packet.channel) {
      channelCounts.set(packet.channel, (channelCounts.get(packet.channel) ?? 0) + 1);
    }
    ids.add(packet.packetId);
    states.add(packet.state);
    sessions.add(packet.sessionId);
    versions.add(packet.version);
  }
  const facets: CaptureFacets = {
    packetNames: [...nameCounts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([name]) => name),
    packetIds: [...ids].sort((left, right) => left - right).map(formatPacketId),
    states: Object.keys(STATE_META).filter((state) => states.has(state)),
    sessions: [...sessions].sort((left, right) => left - right),
    versions: [...versions].sort(),
    channels: [...channelCounts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([channel]) => channel),
  };
  facetsCache.set(packets, facets);
  return facets;
}

export interface SearchSuggestionGroup {
  section: SearchSuggestion["section"];
  items: Array<{ suggestion: SearchSuggestion; index: number }>;
}

/** Group consecutive suggestions by section while keeping global indices. */
export function groupSearchSuggestions(
  suggestions: readonly SearchSuggestion[],
): SearchSuggestionGroup[] {
  const grouped: SearchSuggestionGroup[] = [];
  suggestions.forEach((suggestion, index) => {
    const last = grouped[grouped.length - 1];
    if (last && last.section === suggestion.section) last.items.push({ suggestion, index });
    else grouped.push({ section: suggestion.section, items: [{ suggestion, index }] });
  });
  return grouped;
}

/** Move the active suggestion cursor with wrap-around, starting from either end. */
export function moveSuggestionIndex(current: number, delta: number, count: number): number {
  if (count === 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}
