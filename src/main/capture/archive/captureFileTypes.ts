import type { CAPTURE_ARCHIVE_FORMAT } from "@shared/contracts/captureFiles";
import type {
  PacketCodecSummary,
  PacketDirection,
  PacketProvenance,
  PacketValidity,
  ProtocolState,
} from "@shared/contracts/models";

export const MAX_RECORD_META_BYTES = 64 * 1024 * 1024;

/** Error carrying a stable machine-readable code for AppService mapping. */
export class CaptureFileError extends Error {
  constructor(
    message: string,
    readonly code:
      | "invalid_capture_file"
      | "capture_too_large"
      | "capture_truncated" = "invalid_capture_file",
  ) {
    super(message);
    this.name = "CaptureFileError";
  }
}

export interface CaptureFileSession {
  id: number;
  version: string;
  targetHost: string;
  targetPort: number;
  startedAt: number;
  endedAt?: number;
}

/** One packet ready to be written to a Cheese capture or ReplayMod export. */
export interface CaptureArchivePacket {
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
  raw: Buffer;
  data: unknown;
}

export interface CaptureFileHeader {
  format: string;
  exportedAt: string;
  generator: string;
  packetCount: number;
  chunkCount: number;
  sessions: CaptureFileSession[];
}

export interface ParsedCaptureFile {
  format: typeof CAPTURE_ARCHIVE_FORMAT;
  exportedAt: string;
  generator: string;
  sessions: CaptureFileSession[];
  packets: CaptureArchivePacket[];
  warnings: string[];
  complete: boolean;
}

export interface BuildCaptureFileInput {
  packets: readonly CaptureArchivePacket[];
  sessions: readonly CaptureFileSession[];
  exportedAt: string;
  generator?: string;
}
