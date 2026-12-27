import { stateLabel } from "@/renderer/lib/packets/protocol";
import { formatPacketId } from "@/renderer/lib/text/format";
import type { PacketGroupSort, PacketGroupStat } from "./statsTypes";
import { DEFAULT_PACKET_GROUP_SORT } from "./statsTypes";

export function compareGroupNames(a: PacketGroupStat, b: PacketGroupStat): number {
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.state !== b.state) return a.state < b.state ? -1 : 1;
  return 0;
}

/**
 * Sort packet groups without mutating the input. Count and bandwidth default to
 * descending, names to ascending; ties fall back to the other metrics and then
 * the name. Set `direction: "asc"` to reverse the primary sort.
 */
export function sortPacketGroups(
  groups: readonly PacketGroupStat[],
  sort: PacketGroupSort = DEFAULT_PACKET_GROUP_SORT,
): PacketGroupStat[] {
  const factor = sort.direction === "asc" ? 1 : -1;
  return [...groups].sort((a, b) => {
    if (sort.key === "name") {
      const primary = compareGroupNames(a, b) * factor;
      return primary !== 0 ? primary : b.count - a.count || b.bytes - a.bytes;
    }
    const primary = (sort.key === "count" ? a.count - b.count : a.bytes - b.bytes) * factor;
    if (primary !== 0) return primary;
    const secondary = sort.key === "count" ? b.bytes - a.bytes : b.count - a.count;
    return secondary !== 0 ? secondary : compareGroupNames(a, b);
  });
}

/**
 * Case-insensitive filter over packet name, hex/decimal packet id, state, and
 * direction. An empty query returns a copy of the groups.
 */
export function filterPacketGroups(
  groups: readonly PacketGroupStat[],
  query: string,
): PacketGroupStat[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...groups];
  return groups.filter((group) => {
    const haystack = [
      group.name,
      formatPacketId(group.packetId),
      `0x${group.packetId.toString(16)}`,
      String(group.packetId),
      group.state,
      stateLabel(group.state),
      group.direction,
      group.direction === "incoming" ? "server to client" : "client to server",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}
