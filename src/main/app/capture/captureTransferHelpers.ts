import type { CaptureArchivePacket, CaptureFileSession } from "@/main/capture/archive/captureFile";
import type { StoredPacket } from "@/main/capture/PacketStore";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";

/** Copy one stored packet into the archive shape without retaining lazy cache fields. */
export function toCaptureArchivePacket(packet: StoredPacket): CaptureArchivePacket {
  const metadataOnly = packet.metadataOnly === true;
  return {
    direction: packet.direction,
    state: packet.state,
    version: packet.version,
    packetId: packet.packetId,
    name: packet.name,
    ...(packet.channel ? { channel: packet.channel } : {}),
    ...(packet.codec ? { codec: packet.codec } : {}),
    provenance: packet.provenance,
    ...(packet.validity ? { validity: packet.validity } : {}),
    ...(packet.diagnostic ? { diagnostic: packet.diagnostic } : {}),
    length: packet.length,
    timestamp: packet.timestamp,
    ...(metadataOnly ? { metadataOnly: true } : {}),
    raw: metadataOnly ? Buffer.alloc(0) : Buffer.from(packet.raw),
    data: metadataOnly ? null : packet.data,
  };
}

export function packetsToCaptureArchive(packets: readonly StoredPacket[]): CaptureArchivePacket[] {
  return packets.map(toCaptureArchivePacket);
}

/** Derive capture session metadata from packet summaries when none is live. */
export function sessionFromPackets(packets: readonly CaptureArchivePacket[]): CaptureFileSession {
  const first = packets[0];
  const startedAt = packets.reduce(
    (minimum, packet) => Math.min(minimum, packet.timestamp),
    first?.timestamp ?? 0,
  );
  return {
    version: first?.version ?? "",
    targetHost: "",
    targetPort: 0,
    startedAt,
  };
}

/** Prefer known live session metadata, falling back to the captured packets. */
export function resolveCaptureSession(
  packets: readonly CaptureArchivePacket[],
  known: CaptureFileSession | null,
): CaptureFileSession {
  return known ?? sessionFromPackets(packets);
}

export interface SavedPacketDocument {
  format: "cheese-packet@1";
  savedAt: string;
  packet: Record<string, unknown>;
  decoded: unknown;
  rawHex: string;
}

/** Build the standalone `cheese-packet@1` JSON document written by Save. */
export function buildSavedPacketDocument(
  packet: StoredPacket,
  savedAt: number,
): SavedPacketDocument {
  return {
    format: "cheese-packet@1",
    savedAt: new Date(savedAt).toISOString(),
    packet: {
      id: packet.id,
      direction: packet.direction,
      state: packet.state,
      version: packet.version,
      packetId: `0x${packet.packetId.toString(16).padStart(2, "0")}`,
      name: packet.name,
      ...(packet.channel ? { channel: packet.channel } : {}),
      ...(packet.codec ? { codec: packet.codec } : {}),
      provenance: packet.provenance,
      ...(packet.validity ? { validity: packet.validity } : {}),
      ...(packet.diagnostic ? { diagnostic: packet.diagnostic } : {}),
      length: packet.length,
      timestamp: new Date(packet.timestamp).toISOString(),
    },
    decoded: toJsonSafe(packet.data),
    rawHex: packet.raw.toString("hex"),
  };
}
