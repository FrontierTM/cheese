import {
  type CaptureImportMode,
  type CaptureImportResult,
  MAX_CAPTURE_IMPORT_PACKETS,
  MAX_CAPTURE_IMPORT_RAW_BYTES,
} from "@shared/contracts/captureFiles";
import type { ActionResult } from "@shared/contracts/models";
import { fail, ok } from "@/main/actionResult";
import type { CaptureFileSession } from "@/main/capture/archive/captureFile";
import type { PacketStore } from "@/main/capture/PacketStore";
import { isSupportedVersion } from "@/main/protocol/catalog";
import { allocateSessionId } from "@/main/proxy/ProxyServer";
import type { ParsedCaptureImport } from "./captureImportReader";
import { remapImportedSessions } from "./captureTransferHelpers";

export interface CaptureImportApplyOptions {
  packetStore: PacketStore;
  captureSessions: Map<number, CaptureFileSession>;
  resetCapturePolicyState: () => void;
  setSuppressStoreEvents: (suppressed: boolean) => void;
}

function pruneEndedSessions(sessions: Map<number, CaptureFileSession>): void {
  for (const [sessionId, session] of sessions) {
    if (session.endedAt !== undefined) sessions.delete(sessionId);
  }
}

export async function applyImportedCapture(
  source: ParsedCaptureImport,
  mode: CaptureImportMode,
  options: CaptureImportApplyOptions,
): Promise<ActionResult<CaptureImportResult>> {
  const {
    format,
    sessions: sourceSessions,
    packets: sourcePackets,
    warnings,
    sourceVersion,
  } = source;
  if (sourcePackets.length === 0) {
    const detail =
      warnings.length > 0 ? ` ${warnings[warnings.length - 1]}` : " The file contains no packets.";
    return fail(
      "invalid_capture_file",
      "Could not import capture",
      `No packets could be recovered from this capture file.${detail}`,
    );
  }
  for (const version of new Set(sourcePackets.map((packet) => packet.version))) {
    if (!isSupportedVersion(version)) {
      return fail(
        "unsupported_version",
        "Unsupported Java version",
        `This capture uses Java ${version}, which this Cheese build cannot inspect.`,
        "Update Cheese's protocol catalog or import a capture from a supported version.",
      );
    }
  }
  const importedRawBytes = sourcePackets.reduce((sum, packet) => sum + packet.raw.length, 0);
  if (
    mode === "append" &&
    (options.packetStore.size + sourcePackets.length > MAX_CAPTURE_IMPORT_PACKETS ||
      options.packetStore.bytes + importedRawBytes > MAX_CAPTURE_IMPORT_RAW_BYTES)
  ) {
    return fail(
      "capture_too_large",
      "Capture is full",
      "Appending this file would exceed the 10,000 packet / 64 MiB capture limit.",
      "Replace the current capture instead, or clear it before appending.",
    );
  }

  const { mapping, sessions: importedSessions } = remapImportedSessions(
    sourceSessions,
    sourcePackets,
    allocateSessionId,
  );

  options.packetStore.flush();
  let replacedPackets = 0;
  options.setSuppressStoreEvents(true);
  try {
    if (mode === "replace") {
      replacedPackets = options.packetStore.clear();
      pruneEndedSessions(options.captureSessions);
      options.resetCapturePolicyState();
    }
    for (const packet of sourcePackets) {
      const mappedSessionId = mapping.get(packet.sessionId);
      if (mappedSessionId === undefined) continue;
      const metadataOnly = packet.metadataOnly === true;
      options.packetStore.add(
        {
          sessionId: mappedSessionId,
          direction: packet.direction,
          state: packet.state,
          version: packet.version,
          packetId: packet.packetId,
          name: packet.name,
          ...(packet.channel !== undefined ? { channel: packet.channel } : {}),
          ...(packet.codec ? { codec: packet.codec } : {}),
          provenance: packet.provenance,
          ...(packet.validity !== undefined ? { validity: packet.validity } : {}),
          ...(packet.diagnostic !== undefined ? { diagnostic: packet.diagnostic } : {}),
          data: metadataOnly ? null : packet.data,
          raw: metadataOnly ? Buffer.alloc(0) : packet.raw,
          timestamp: packet.timestamp,
        },
        { metadataOnly, length: packet.length },
      );
    }
    for (const [newId, session] of importedSessions) {
      options.captureSessions.set(newId, session);
    }
    options.packetStore.flush();
  } finally {
    options.setSuppressStoreEvents(false);
  }
  return ok({
    format,
    mode,
    importedPackets: sourcePackets.length,
    replacedPackets,
    sessionCount: importedSessions.size,
    packets: options.packetStore.getSummaries(),
    captureGeneration: options.packetStore.currentGeneration,
    warnings,
    ...(sourceVersion ? { sourceVersion } : {}),
    scope: format === "cheese" ? "full" : "clientbound",
  });
}
