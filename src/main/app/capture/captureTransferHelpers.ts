import type { CaptureArchivePacket, CaptureFileSession } from "@/main/capture/archive/captureFile";
import type { StoredPacket } from "@/main/capture/PacketStore";
import { toJsonSafe } from "@/main/capture/preview/jsonSafe";

/** Copy one stored packet into the archive shape without retaining lazy cache fields. */
export function toCaptureArchivePacket(packet: StoredPacket): CaptureArchivePacket {
  const metadataOnly = packet.metadataOnly === true;
  return {
    sessionId: packet.sessionId,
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

/** Merge known live session metadata with first-seen session summaries from the archive. */
export function buildCaptureFileSessions(
  packets: readonly CaptureArchivePacket[],
  knownSessions: ReadonlyMap<number, CaptureFileSession>,
): CaptureFileSession[] {
  const firstTimestamps = new Map<number, number>();
  const firstVersions = new Map<number, string>();
  for (const packet of packets) {
    const previous = firstTimestamps.get(packet.sessionId);
    if (previous === undefined || packet.timestamp < previous) {
      firstTimestamps.set(packet.sessionId, packet.timestamp);
    }
    if (!firstVersions.has(packet.sessionId)) {
      firstVersions.set(packet.sessionId, packet.version);
    }
  }
  const sessions: CaptureFileSession[] = [];
  for (const [id, startedAt] of firstTimestamps) {
    const known = knownSessions.get(id);
    sessions.push(
      known
        ? { ...known, id }
        : {
            id,
            version: firstVersions.get(id) ?? "",
            targetHost: "",
            targetPort: 0,
            startedAt,
          },
    );
  }
  return sessions.sort((left, right) => left.id - right.id);
}

/** Re-key imported session ids through the process-wide allocator. */
export function remapImportedSessions(
  sourceSessions: readonly CaptureFileSession[],
  sourcePackets: readonly CaptureArchivePacket[],
  allocateId: () => number,
): { mapping: Map<number, number>; sessions: Map<number, CaptureFileSession> } {
  const sourceSessionMap = new Map(sourceSessions.map((session) => [session.id, session]));
  const firstTimestampBySession = new Map<number, number>();
  const firstVersionBySession = new Map<number, string>();
  for (const packet of sourcePackets) {
    const previous = firstTimestampBySession.get(packet.sessionId);
    if (previous === undefined || packet.timestamp < previous) {
      firstTimestampBySession.set(packet.sessionId, packet.timestamp);
    }
    if (!firstVersionBySession.has(packet.sessionId)) {
      firstVersionBySession.set(packet.sessionId, packet.version);
    }
  }

  const mapping = new Map<number, number>();
  const sessions = new Map<number, CaptureFileSession>();
  for (const packet of sourcePackets) {
    if (mapping.has(packet.sessionId)) continue;
    const newId = allocateId();
    mapping.set(packet.sessionId, newId);
    const source = sourceSessionMap.get(packet.sessionId);
    sessions.set(newId, {
      id: newId,
      version: firstVersionBySession.get(packet.sessionId) || source?.version || packet.version,
      targetHost: source?.targetHost ?? "",
      targetPort: source?.targetPort ?? 0,
      startedAt:
        source?.startedAt ?? firstTimestampBySession.get(packet.sessionId) ?? packet.timestamp,
      ...(source?.endedAt !== undefined ? { endedAt: source.endedAt } : {}),
    });
  }
  return { mapping, sessions };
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
      sessionId: packet.sessionId,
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
