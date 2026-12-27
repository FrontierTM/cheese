import type {
  HiddenPacketType,
  HiddenPacketTypes,
  PacketDirection,
  PacketSummary,
  PacketTypeInfo,
  ProtocolState,
} from "@shared/contracts/models";
import { hiddenPacketTypeKey, isPacketHidden } from "@shared/filters/hiddenPackets";
import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { PROTOCOL_STATES, stateLabel } from "@/renderer/lib/packets/protocol";
import { formatPacketId } from "@/renderer/lib/text/format";

export type PacketTypesLoadState =
  | { status: "loading"; types: PacketTypeInfo[] }
  | { status: "ready"; types: PacketTypeInfo[] }
  | { status: "error"; types: PacketTypeInfo[]; error: string };

export type TypeStateFilter = "all" | ProtocolState;
export type TypeDirectionFilter = "all" | PacketDirection;

export const STATE_FILTER_OPTIONS: readonly { value: TypeStateFilter; label: string }[] = [
  { value: "all", label: "All states" },
  ...PROTOCOL_STATES.map((state) => ({ value: state, label: stateLabel(state) })),
];

export const DIRECTION_FILTER_OPTIONS: readonly { value: TypeDirectionFilter; label: string }[] = [
  { value: "all", label: "Both directions" },
  { value: "incoming", label: "Incoming (server → client)" },
  { value: "outgoing", label: "Outgoing (client → server)" },
];

export interface PacketTypeGroup {
  key: string;
  state: ProtocolState;
  direction: PacketDirection;
  types: PacketTypeInfo[];
}

export function groupPacketTypes(types: readonly PacketTypeInfo[]): PacketTypeGroup[] {
  const groups = new Map<string, PacketTypeGroup>();
  for (const type of types) {
    const key = `${type.state}\u0000${type.direction}`;
    const existing = groups.get(key);
    if (existing) {
      existing.types.push(type);
    } else {
      groups.set(key, { key, state: type.state, direction: type.direction, types: [type] });
    }
  }
  return [...groups.values()];
}

export function entrySummary(entry: HiddenPacketType): string {
  const direction = entry.direction === "incoming" ? "in" : "out";
  return `${entry.state} · ${direction} · ${entry.name}`;
}

export function compareVersionLabels(left: string, right: string): number {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

export function filterPacketTypes(
  types: readonly PacketTypeInfo[],
  query: string,
  stateFilter: TypeStateFilter,
  directionFilter: TypeDirectionFilter,
): PacketTypeInfo[] {
  const needle = query.trim().toLowerCase();
  return types.filter((type) => {
    if (stateFilter !== "all" && type.state !== stateFilter) return false;
    if (directionFilter !== "all" && type.direction !== directionFilter) return false;
    if (!needle) return true;
    const id = formatPacketId(type.packetId).toLowerCase();
    return (
      type.name.toLowerCase().includes(needle) ||
      id.includes(needle) ||
      String(type.packetId) === needle
    );
  });
}

export function countCapturedPacketTypes(
  packets: readonly PacketSummary[],
  version: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const packet of packets) {
    if (packet.version !== version) continue;
    const key = hiddenPacketTypeKey({
      state: packet.state,
      direction: packet.direction,
      name: payloadBasePacketName(packet.name),
    });
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function countCapturedHiddenPackets(
  packets: readonly PacketSummary[],
  version: string,
  hiddenPacketTypes: HiddenPacketTypes,
): number {
  let count = 0;
  for (const packet of packets) {
    if (packet.version === version && isPacketHidden(packet, hiddenPacketTypes)) count += 1;
  }
  return count;
}
