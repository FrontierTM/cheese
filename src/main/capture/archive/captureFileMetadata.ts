import {
  CAPTURE_ARCHIVE_FORMAT,
  MAX_CAPTURE_IMPORT_PACKETS,
  MAX_CAPTURE_IMPORT_RAW_BYTES,
} from "@shared/contracts/captureFiles";
import type {
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketProvenanceReason,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";
import { isRecord } from "@shared/validation/guards";
import {
  CaptureFileError,
  type CaptureFileHeader,
  type CaptureFileSession,
} from "./captureFileTypes";

const PROTOCOL_STATES: readonly ProtocolState[] = [
  "handshaking",
  "status",
  "login",
  "configuration",
  "play",
];
const PROVENANCE_REASONS: readonly PacketProvenanceReason[] = [
  "handshake",
  "login_start",
  "login_acknowledged",
  "spoofed_uuid",
  "chat_session",
  "chat_signing",
  "chat_acknowledgement",
  "transfer_redirect",
];

/* ------------------------------------------------------------------ */
/* Validation helpers                                                   */

/* ------------------------------------------------------------------ */

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readBoundedString(
  value: unknown,
  maxLength: number,
  label: string,
  allowEmpty = false,
): string {
  if (
    typeof value !== "string" ||
    value.length > maxLength ||
    (!allowEmpty && value.length === 0)
  ) {
    throw new CaptureFileError(`${label} is invalid.`);
  }
  return value;
}

function readOptionalBoundedString(
  value: unknown,
  maxLength: number,
  label: string,
): string | undefined {
  if (value === undefined) return undefined;
  return readBoundedString(value, maxLength, label, true);
}

function readProvenance(value: unknown): PacketProvenance {
  if (!isRecord(value)) throw new CaptureFileError("Packet provenance is invalid.");
  if (value.kind === "relayed") return { kind: "relayed" };
  if (value.kind === "proxy_generated" || value.kind === "proxy_rewritten") {
    if (!(PROVENANCE_REASONS as readonly unknown[]).includes(value.reason)) {
      throw new CaptureFileError("Packet provenance reason is invalid.");
    }
    return { kind: value.kind, reason: value.reason as PacketProvenanceReason };
  }
  throw new CaptureFileError("Packet provenance is invalid.");
}

function readCodec(value: unknown): PacketCodecSummary | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new CaptureFileError("Packet codec metadata is invalid.");
  const id = readBoundedString(value.id, 160, "Codec id");
  const label = readBoundedString(value.label, 240, "Codec label", true);
  if (value.source !== "builtin" && value.source !== "custom") {
    throw new CaptureFileError("Codec source is invalid.");
  }
  if (value.status !== "ok" && value.status !== "error") {
    throw new CaptureFileError("Codec status is invalid.");
  }
  const error = readOptionalBoundedString(value.error, 1000, "Codec error");
  return {
    id,
    label,
    source: value.source,
    status: value.status,
    ...(error !== undefined ? { error } : {}),
  };
}

function readSession(value: unknown): CaptureFileSession {
  if (!isRecord(value)) throw new CaptureFileError("Capture session metadata is invalid.");
  if (!isNonNegativeInteger(value.id)) throw new CaptureFileError("Capture session id is invalid.");
  const version = readBoundedString(value.version, 64, "Capture version");
  const targetHost = readBoundedString(value.targetHost, 512, "Capture target host", true);
  if (!isNonNegativeInteger(value.targetPort) || value.targetPort > 65535) {
    throw new CaptureFileError("Capture target port is invalid.");
  }
  if (!isFiniteTimestamp(value.startedAt)) {
    throw new CaptureFileError("Capture session start time is invalid.");
  }
  if (value.endedAt !== undefined && !isFiniteTimestamp(value.endedAt)) {
    throw new CaptureFileError("Capture session end time is invalid.");
  }
  return {
    id: value.id,
    version,
    targetHost,
    targetPort: value.targetPort,
    startedAt: value.startedAt,
    ...(value.endedAt !== undefined ? { endedAt: value.endedAt as number } : {}),
  };
}

export function readHeader(value: unknown): CaptureFileHeader {
  if (!isRecord(value)) throw new CaptureFileError("Capture header is malformed.");
  if (value.format !== CAPTURE_ARCHIVE_FORMAT) {
    throw new CaptureFileError("Unsupported Cheese capture format.");
  }
  const exportedAt = readBoundedString(value.exportedAt, 64, "Export timestamp");
  const generator = readBoundedString(value.generator, 160, "Generator", true);
  if (!isNonNegativeInteger(value.packetCount))
    throw new CaptureFileError("Capture packet count is invalid.");
  if (!isNonNegativeInteger(value.chunkCount))
    throw new CaptureFileError("Capture chunk count is invalid.");
  if (!Array.isArray(value.sessions) || value.sessions.length > MAX_CAPTURE_IMPORT_PACKETS) {
    throw new CaptureFileError("Capture session list is invalid.");
  }
  return {
    format: CAPTURE_ARCHIVE_FORMAT,
    exportedAt,
    generator,
    packetCount: value.packetCount,
    chunkCount: value.chunkCount,
    sessions: value.sessions.map(readSession),
  };
}

export interface PacketMeta {
  sessionId: number;
  direction: PacketDirection;
  state: ProtocolState;
  version: string;
  packetId: number;
  name: string;
  channel?: string;
  codec?: PacketCodecSummary;
  provenance: PacketProvenance;
  validity?: PacketValidity;
  diagnostic?: string;
  length: number;
  timestamp: number;
  metadataOnly?: boolean;
  data: unknown;
}

export function readPacketMeta(value: unknown): PacketMeta {
  if (!isRecord(value)) throw new CaptureFileError("Capture packet metadata is invalid.");
  if (!isNonNegativeInteger(value.sessionId))
    throw new CaptureFileError("Packet session id is invalid.");
  if (value.direction !== "incoming" && value.direction !== "outgoing") {
    throw new CaptureFileError("Packet direction is invalid.");
  }
  if (!(PROTOCOL_STATES as readonly unknown[]).includes(value.state)) {
    throw new CaptureFileError("Packet state is invalid.");
  }
  const version = readBoundedString(value.version, 64, "Packet version");
  if (!isNonNegativeInteger(value.packetId) || value.packetId > 0xffffffff) {
    throw new CaptureFileError("Packet id is invalid.");
  }
  const name = readBoundedString(value.name, 512, "Packet name");
  const channel = readOptionalBoundedString(value.channel, 512, "Packet channel");
  const codec = readCodec(value.codec);
  const provenance = readProvenance(value.provenance);
  if (value.validity !== undefined && value.validity !== "valid" && value.validity !== "invalid") {
    throw new CaptureFileError("Packet validity is invalid.");
  }
  const diagnostic = readOptionalBoundedString(value.diagnostic, 4000, "Packet diagnostic");
  if (!isNonNegativeInteger(value.length) || value.length > MAX_CAPTURE_IMPORT_RAW_BYTES) {
    throw new CaptureFileError("Packet payload length is invalid.");
  }
  if (!isFiniteTimestamp(value.timestamp))
    throw new CaptureFileError("Packet timestamp is invalid.");
  if (value.metadataOnly !== undefined && typeof value.metadataOnly !== "boolean") {
    throw new CaptureFileError("Packet metadata-only marker is invalid.");
  }
  if (!Object.hasOwn(value, "data")) throw new CaptureFileError("Packet decoded data is missing.");
  return {
    sessionId: value.sessionId,
    direction: value.direction,
    state: value.state as ProtocolState,
    version,
    packetId: value.packetId,
    name,
    ...(channel !== undefined ? { channel } : {}),
    ...(codec ? { codec } : {}),
    provenance,
    ...(value.validity !== undefined ? { validity: value.validity as PacketValidity } : {}),
    ...(diagnostic !== undefined ? { diagnostic } : {}),
    length: value.length,
    timestamp: value.timestamp,
    ...(value.metadataOnly === true ? { metadataOnly: true } : {}),
    data: value.data,
  };
}
