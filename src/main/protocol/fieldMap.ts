import type { PacketDirection, PacketFieldMap, ProtocolState } from "@shared/contracts/models";
import { extractPacketFieldMap } from "./generated/nmpSlim.js";

export interface FieldMapInput {
  version: string;
  state: ProtocolState;
  direction: PacketDirection;
  raw: Buffer;
}

/**
 * Computes the field-to-byte map lazily for one stored packet. Never throws:
 * packets the interpreted span reader cannot parse simply have no field map.
 */
export function buildPacketFieldMap(input: FieldMapInput): PacketFieldMap | null {
  try {
    return extractPacketFieldMap(input);
  } catch {
    return null;
  }
}
