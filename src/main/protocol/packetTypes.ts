import type { PacketDirection, PacketTypeInfo } from "@shared/contracts/models";
import {
  comparePacketTypes,
  PACKET_DIRECTION_ORDER,
  PROTOCOL_STATE_ORDER,
} from "@shared/filters/hiddenPackets";
import { loadVersionData } from "./catalog";

const packetTypeCache = new Map<string, PacketTypeInfo[]>();

/** Packet id → name mappings declared by one version/state/direction protocol. */
export function readPacketMappings(
  version: string,
  state: (typeof PROTOCOL_STATE_ORDER)[number],
  direction: PacketDirection,
): Array<{ packetId: number; name: string }> {
  const protocolData = loadVersionData(version).protocol as Record<string, unknown>;
  const stateData = protocolData?.[state] as Record<string, unknown> | undefined;
  const wireDirection = direction === "incoming" ? "toClient" : "toServer";
  const directionData = stateData?.[wireDirection] as Record<string, unknown> | undefined;
  const types = directionData?.types as Record<string, unknown> | undefined;
  const packetType = types?.packet;
  if (
    !Array.isArray(packetType) ||
    packetType[0] !== "container" ||
    !Array.isArray(packetType[1])
  ) {
    return [];
  }

  for (const field of packetType[1] as unknown[]) {
    if (!field || typeof field !== "object") continue;
    const type = (field as { type?: unknown }).type;
    if (!Array.isArray(type) || type[0] !== "mapper") continue;
    const options = type[1] as { mappings?: unknown } | undefined;
    const mappings = options?.mappings;
    if (!mappings || typeof mappings !== "object") return [];
    const result: Array<{ packetId: number; name: string }> = [];
    for (const [rawId, value] of Object.entries(mappings as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const packetId = Number(rawId);
      if (Number.isInteger(packetId) && packetId >= 0) result.push({ packetId, name: value });
    }
    return result;
  }
  return [];
}

/**
 * Packet types (id, name, state, direction) declared by a version's protocol
 * data. Cached per version label; used by the view-only hidden-packet manager
 * and its presets.
 */
export function listPacketTypes(version: string): PacketTypeInfo[] {
  const cached = packetTypeCache.get(version);
  if (cached) return cached;
  const types: PacketTypeInfo[] = [];
  for (const state of PROTOCOL_STATE_ORDER) {
    for (const direction of PACKET_DIRECTION_ORDER) {
      for (const mapping of readPacketMappings(version, state, direction)) {
        types.push({ ...mapping, state, direction });
      }
    }
  }
  types.sort(comparePacketTypes);
  packetTypeCache.set(version, types);
  return types;
}
