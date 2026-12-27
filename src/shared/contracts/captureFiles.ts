import { payloadBasePacketName } from "@shared/protocol/customPayload";
import { hasControlCharacters } from "@shared/validation/guards";
import { readExportDirectoryField } from "./exports";
import type { PacketSummary } from "./models";

/** Versioned Cheese whole-capture archive format. */
export const CAPTURE_ARCHIVE_FORMAT = "cheese-capture@1";
/** Generator string written into Cheese capture headers and ReplayMod metadata. */
export const CAPTURE_GENERATOR = "Cheese 0.1.0";
/** ReplayMod metadata file format version written by Cheese. */
export const MCPR_FILE_FORMAT_VERSION = 14;

/** Import limits matching the live capture ring (10,000 packets / 64 MiB payloads). */
export const MAX_CAPTURE_IMPORT_PACKETS = 10_000;
export const MAX_CAPTURE_IMPORT_RAW_BYTES = 64 * 1024 * 1024;
export const MAX_CAPTURE_IMPORT_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
/** Defensive cap for one capture chunk's uncompressed payload. */
export const MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;

/** Login-state clientbound packets ReplayMod itself skips while recording. */
export const MCPR_EXCLUDED_LOGIN_PACKET_NAMES = ["encryption_begin", "compress"] as const;

export type CaptureExportFormat = "cheese" | "mcpr";
export type CaptureImportMode = "append" | "replace";
export type CaptureImportFormat = "cheese" | "mcpr";

export interface CaptureExportInput {
  format: CaptureExportFormat;
  /** Required for MCPR exports: one session = one protocol version and one replay stream. */
  sessionId?: number;
  /** Absolute folder chosen in the export-location popup; omitted means Downloads/Cheese. */
  directory?: string;
}

export interface CaptureExportOmissions {
  outgoing: number;
  metadataOnly: number;
  otherState: number;
  loginHandshake: number;
}

export interface CaptureExportResult {
  format: CaptureExportFormat;
  path: string;
  filename: string;
  /** Resolved folder the file was written to. */
  directory: string;
  /** Packets written to the exported file. */
  packetCount: number;
  sessionCount: number;
  sizeBytes: number;
  /** Cheese capture exports only. */
  metadataOnlyCount?: number;
  /** ReplayMod exports only. */
  sessionId?: number;
  version?: string;
  protocol?: number;
  durationMs?: number;
  omittedPackets?: number;
  omissions?: CaptureExportOmissions;
  /** Synthetic LoginSuccess/FinishConfiguration packets added for play-only sessions. */
  syntheticPackets?: number;
}

export interface CaptureImportInput {
  path: string;
  mode: CaptureImportMode;
}

export interface CaptureImportResult {
  format: CaptureImportFormat;
  mode: CaptureImportMode;
  importedPackets: number;
  /** Packets cleared from the current capture before a replacement import. */
  replacedPackets: number;
  sessionCount: number;
  packets: PacketSummary[];
  captureGeneration: number;
  warnings: string[];
  sourceVersion?: string;
  /** `full` for Cheese captures; `clientbound` for ReplayMod replays. */
  scope: "full" | "clientbound";
}

export type CaptureExportInputResult =
  { ok: true; input: CaptureExportInput } | { ok: false; message: string };

export function readCaptureExportInput(value: unknown): CaptureExportInputResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "The export request is malformed." };
  }
  const record = value as Record<string, unknown>;
  if (record.format !== "cheese" && record.format !== "mcpr") {
    return {
      ok: false,
      message: "Choose Cheese capture or ReplayMod replay as the export format.",
    };
  }
  const directory = readExportDirectoryField(record.directory);
  if (!directory.ok) return directory;
  const destination = directory.directory ? { directory: directory.directory } : {};
  if (record.format === "cheese") return { ok: true, input: { format: "cheese", ...destination } };
  if (
    typeof record.sessionId !== "number" ||
    !Number.isSafeInteger(record.sessionId) ||
    record.sessionId < 0
  ) {
    return { ok: false, message: "Choose a session to export as a ReplayMod replay." };
  }
  return { ok: true, input: { format: "mcpr", sessionId: record.sessionId, ...destination } };
}

export type CaptureImportInputResult =
  { ok: true; input: CaptureImportInput } | { ok: false; message: string };

export function readCaptureImportInput(value: unknown): CaptureImportInputResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "The import request is malformed." };
  }
  const record = value as Record<string, unknown>;
  if (typeof record.path !== "string") {
    return { ok: false, message: "Choose a capture file to import." };
  }
  const path = record.path.trim();
  if (!path || path.length > 4096 || hasControlCharacters(path)) {
    return { ok: false, message: "The capture file path is invalid." };
  }
  if (record.mode !== "append" && record.mode !== "replace") {
    return { ok: false, message: "Choose Append or Replace for the import mode." };
  }
  return { ok: true, input: { path, mode: record.mode } };
}

export type McprOmissionReason = "outgoing" | "metadata_only" | "state" | "login_handshake";

export type McprReplayPacket = Pick<PacketSummary, "direction" | "state" | "name" | "metadataOnly">;

/**
 * Why a captured packet cannot appear in a ReplayMod replay, or `null` when it
 * can. ReplayMod stores one clientbound stream, so outgoing, status/handshake,
 * payload-dropped (metadata-only), and login encryption/compression packets are
 * omitted. Login success and configuration re-entry packets are kept because
 * ReplayStudio uses them to follow state transitions.
 */
export function mcprOmissionReason(packet: McprReplayPacket): McprOmissionReason | null {
  if (packet.direction !== "incoming") return "outgoing";
  if (packet.metadataOnly) return "metadata_only";
  if (packet.state !== "login" && packet.state !== "configuration" && packet.state !== "play") {
    return "state";
  }
  if (
    packet.state === "login" &&
    (MCPR_EXCLUDED_LOGIN_PACKET_NAMES as readonly string[]).includes(
      payloadBasePacketName(packet.name),
    )
  ) {
    return "login_handshake";
  }
  return null;
}

export function isMcprRecordablePacket(packet: McprReplayPacket): boolean {
  return mcprOmissionReason(packet) === null;
}

export interface McprSessionSummary {
  sessionId: number;
  version: string;
  totalPackets: number;
  recordablePackets: number;
  omittedPackets: number;
  omittedOutgoing: number;
  omittedMetadataOnly: number;
  omittedOtherState: number;
  omittedLoginHandshake: number;
  latestTimestamp: number;
}

/** Group captured summaries into one ReplayMod export candidate per session. */
export function summarizeMcprSessions(packets: readonly PacketSummary[]): McprSessionSummary[] {
  const bySession = new Map<number, McprSessionSummary>();
  for (const packet of packets) {
    let session = bySession.get(packet.sessionId);
    if (!session) {
      session = {
        sessionId: packet.sessionId,
        version: packet.version,
        totalPackets: 0,
        recordablePackets: 0,
        omittedPackets: 0,
        omittedOutgoing: 0,
        omittedMetadataOnly: 0,
        omittedOtherState: 0,
        omittedLoginHandshake: 0,
        latestTimestamp: packet.timestamp,
      };
      bySession.set(packet.sessionId, session);
    }
    session.totalPackets += 1;
    if (packet.timestamp > session.latestTimestamp) session.latestTimestamp = packet.timestamp;
    const omission = mcprOmissionReason(packet);
    if (omission === null) {
      session.recordablePackets += 1;
      continue;
    }
    session.omittedPackets += 1;
    if (omission === "outgoing") session.omittedOutgoing += 1;
    else if (omission === "metadata_only") session.omittedMetadataOnly += 1;
    else if (omission === "state") session.omittedOtherState += 1;
    else session.omittedLoginHandshake += 1;
  }
  return [...bySession.values()].sort(
    (left, right) =>
      right.latestTimestamp - left.latestTimestamp || right.sessionId - left.sessionId,
  );
}

export function countMcprOmissions(packets: readonly McprReplayPacket[]): CaptureExportOmissions {
  const omissions: CaptureExportOmissions = {
    outgoing: 0,
    metadataOnly: 0,
    otherState: 0,
    loginHandshake: 0,
  };
  for (const packet of packets) {
    const reason = mcprOmissionReason(packet);
    if (reason === "outgoing") omissions.outgoing += 1;
    else if (reason === "metadata_only") omissions.metadataOnly += 1;
    else if (reason === "state") omissions.otherState += 1;
    else if (reason === "login_handshake") omissions.loginHandshake += 1;
  }
  return omissions;
}
