import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";
import {
  CAPTURE_ARCHIVE_FORMAT,
  MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES,
  MAX_CAPTURE_IMPORT_FILE_BYTES,
  MAX_CAPTURE_IMPORT_PACKETS,
  MAX_CAPTURE_IMPORT_RAW_BYTES,
  MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES,
} from "@shared/contracts/captureFiles";
import { decodeCaptureData } from "./captureFileCodec";
import {
  CAPTURE_CHUNK_MAGIC,
  CAPTURE_CHUNK_MAX_PACKETS,
  CAPTURE_FILE_CONTAINER_VERSION,
  CAPTURE_FILE_MAGIC,
  CAPTURE_TRAILER_MAGIC,
  CHUNK_HEADER_BYTES,
  HEADER_PREFIX_BYTES,
  MAX_HEADER_BYTES,
  TRAILER_BYTES,
} from "./captureFileFormat";
import { readHeader, readPacketMeta } from "./captureFileMetadata";
import {
  type CaptureArchivePacket,
  CaptureFileError,
  MAX_RECORD_META_BYTES,
  type ParsedCaptureFile,
} from "./captureFileTypes";
import { crc32 } from "./crc32";

const inflateRawAsync = promisify(inflateRaw) as (
  buffer: Uint8Array,
  options?: { maxOutputLength?: number },
) => Promise<Buffer>;

function addWarning(warnings: string[], message: string): void {
  if (!warnings.includes(message)) warnings.push(message);
}

function parseChunkRecords(rawChunk: Buffer): CaptureArchivePacket[] {
  const packets: CaptureArchivePacket[] = [];
  let cursor = 0;
  if (rawChunk.length < 4) throw new CaptureFileError("Capture chunk is truncated.");
  const count = rawChunk.readUInt32BE(cursor);
  cursor += 4;
  if (count > CAPTURE_CHUNK_MAX_PACKETS) {
    throw new CaptureFileError("Capture chunk contains too many packets.");
  }
  for (let index = 0; index < count; index += 1) {
    if (cursor + 4 > rawChunk.length) throw new CaptureFileError("Capture record is truncated.");
    const metaLength = rawChunk.readUInt32BE(cursor);
    cursor += 4;
    if (
      metaLength === 0 ||
      metaLength > MAX_RECORD_META_BYTES ||
      cursor + metaLength > rawChunk.length
    ) {
      throw new CaptureFileError("Capture record metadata is invalid.");
    }
    let metaValue: unknown;
    try {
      metaValue = JSON.parse(rawChunk.subarray(cursor, cursor + metaLength).toString("utf8"));
    } catch {
      throw new CaptureFileError("Capture record metadata is not valid JSON.");
    }
    cursor += metaLength;
    const meta = readPacketMeta(metaValue);
    if (cursor + 4 > rawChunk.length)
      throw new CaptureFileError("Capture record payload is truncated.");
    const rawLength = rawChunk.readUInt32BE(cursor);
    cursor += 4;
    if (rawLength > MAX_CAPTURE_IMPORT_RAW_BYTES || cursor + rawLength > rawChunk.length) {
      throw new CaptureFileError("Capture record payload is invalid.");
    }
    const raw =
      rawLength > 0 ? Buffer.from(rawChunk.subarray(cursor, cursor + rawLength)) : Buffer.alloc(0);
    cursor += rawLength;
    const metadataOnly = meta.metadataOnly === true;
    if (metadataOnly) {
      if (rawLength !== 0)
        throw new CaptureFileError("Metadata-only packet unexpectedly contains payload bytes.");
    } else if (rawLength !== meta.length) {
      throw new CaptureFileError("Packet payload length does not match its summary.");
    }
    packets.push({
      sessionId: meta.sessionId,
      direction: meta.direction,
      state: meta.state,
      version: meta.version,
      packetId: meta.packetId,
      name: meta.name,
      ...(meta.channel !== undefined ? { channel: meta.channel } : {}),
      ...(meta.codec ? { codec: meta.codec } : {}),
      provenance: meta.provenance,
      ...(meta.validity !== undefined ? { validity: meta.validity } : {}),
      ...(meta.diagnostic !== undefined ? { diagnostic: meta.diagnostic } : {}),
      length: meta.length,
      timestamp: meta.timestamp,
      ...(metadataOnly ? { metadataOnly: true } : {}),
      raw,
      data: metadataOnly ? null : decodeCaptureData(meta.data),
    });
  }
  if (cursor !== rawChunk.length) throw new CaptureFileError("Capture chunk has trailing bytes.");
  return packets;
}

/**
 * Parse a `.cheese` archive, recovering every complete checksummed chunk if the
 * file is truncated or a later chunk is corrupt. Returns warnings and
 * `complete: false` instead of hiding partial recovery.
 */
export async function parseCaptureFile(data: Buffer): Promise<ParsedCaptureFile> {
  if (data.length > MAX_CAPTURE_IMPORT_FILE_BYTES) {
    throw new CaptureFileError(
      "Capture file is too large to import (limit 512 MiB).",
      "capture_too_large",
    );
  }
  if (data.length < HEADER_PREFIX_BYTES || !data.subarray(0, 8).equals(CAPTURE_FILE_MAGIC)) {
    throw new CaptureFileError("This is not a Cheese capture file (missing CHSCAP01 header).");
  }
  const containerVersion = data.readUInt32BE(8);
  if (containerVersion !== CAPTURE_FILE_CONTAINER_VERSION) {
    throw new CaptureFileError(
      `Unsupported Cheese capture container version ${containerVersion}. This build reads version ${CAPTURE_FILE_CONTAINER_VERSION}.`,
    );
  }
  const headerLength = data.readUInt32BE(12);
  if (
    headerLength === 0 ||
    headerLength > MAX_HEADER_BYTES ||
    HEADER_PREFIX_BYTES + headerLength > data.length
  ) {
    throw new CaptureFileError("Cheese capture header is truncated or invalid.");
  }
  let headerValue: unknown;
  try {
    headerValue = JSON.parse(
      data.subarray(HEADER_PREFIX_BYTES, HEADER_PREFIX_BYTES + headerLength).toString("utf8"),
    );
  } catch {
    throw new CaptureFileError("Cheese capture header is not valid JSON.");
  }
  const header = readHeader(headerValue);
  const warnings: string[] = [];
  const packets: CaptureArchivePacket[] = [];
  let cursor = HEADER_PREFIX_BYTES + headerLength;
  let chunksRead = 0;
  let stoppedEarly = false;
  let totalUncompressed = 0;
  let totalRawBytes = 0;

  while (chunksRead < header.chunkCount) {
    const remaining = data.length - cursor;
    if (remaining < CHUNK_HEADER_BYTES) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture file ended early; recovered ${packets.length} of ${header.packetCount} packets.`,
      );
      break;
    }
    if (!data.subarray(cursor, cursor + 4).equals(CAPTURE_CHUNK_MAGIC)) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture chunk ${chunksRead + 1} is corrupt; recovered ${packets.length} of ${header.packetCount} packets before it.`,
      );
      break;
    }
    const compressedLength = data.readUInt32BE(cursor + 4);
    const rawLength = data.readUInt32BE(cursor + 8);
    const checksum = data.readUInt32BE(cursor + 12);
    const payloadStart = cursor + CHUNK_HEADER_BYTES;
    if (
      rawLength > MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES ||
      compressedLength > MAX_CAPTURE_IMPORT_FILE_BYTES ||
      payloadStart + compressedLength > data.length
    ) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture chunk ${chunksRead + 1} is truncated or too large; recovered ${packets.length} of ${header.packetCount} packets before it.`,
      );
      break;
    }
    if (totalUncompressed + rawLength > MAX_CAPTURE_IMPORT_UNCOMPRESSED_BYTES) {
      throw new CaptureFileError(
        "Capture expands beyond the 512 MiB import limit.",
        "capture_too_large",
      );
    }
    const compressed = data.subarray(payloadStart, payloadStart + compressedLength);
    let rawChunk: Buffer;
    try {
      rawChunk = await inflateRawAsync(compressed, {
        maxOutputLength: Math.max(1, rawLength),
      });
    } catch (error) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture chunk ${chunksRead + 1} could not be decompressed (${error instanceof Error ? error.message : String(error)}); recovered ${packets.length} of ${header.packetCount} packets before it.`,
      );
      break;
    }
    if (rawChunk.length !== rawLength || crc32(rawChunk) !== checksum) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture chunk ${chunksRead + 1} failed its integrity check; recovered ${packets.length} of ${header.packetCount} packets before it.`,
      );
      break;
    }
    let records: CaptureArchivePacket[];
    try {
      records = parseChunkRecords(rawChunk);
    } catch (error) {
      stoppedEarly = true;
      addWarning(
        warnings,
        `Capture chunk ${chunksRead + 1} contains an invalid record (${error instanceof Error ? error.message : String(error)}); recovered ${packets.length} of ${header.packetCount} packets before it.`,
      );
      break;
    }
    for (const record of records) {
      if (packets.length >= MAX_CAPTURE_IMPORT_PACKETS) {
        throw new CaptureFileError(
          `Capture contains more than ${MAX_CAPTURE_IMPORT_PACKETS.toLocaleString()} packets, the Cheese workbench limit.`,
          "capture_too_large",
        );
      }
      totalRawBytes += record.raw.length;
      if (totalRawBytes > MAX_CAPTURE_IMPORT_RAW_BYTES) {
        throw new CaptureFileError(
          "Capture payloads exceed the 64 MiB import limit.",
          "capture_too_large",
        );
      }
      packets.push(record);
    }
    totalUncompressed += rawLength;
    cursor = payloadStart + compressedLength;
    chunksRead += 1;
  }

  let complete = !stoppedEarly;
  let trailerPacketCount: number | null = null;
  let trailerChunkCount: number | null = null;
  let trailerTotalUncompressed: number | null = null;
  if (complete) {
    if (
      cursor + TRAILER_BYTES > data.length ||
      !data.subarray(cursor, cursor + 8).equals(CAPTURE_TRAILER_MAGIC)
    ) {
      complete = false;
      addWarning(
        warnings,
        `Capture file is incomplete (missing trailer); recovered ${packets.length} verified packets.`,
      );
    } else {
      trailerPacketCount = data.readUInt32BE(cursor + 8);
      trailerChunkCount = data.readUInt32BE(cursor + 12);
      trailerTotalUncompressed = data.readUInt32BE(cursor + 16);
      cursor += TRAILER_BYTES;
      if (
        trailerPacketCount !== packets.length ||
        trailerChunkCount !== chunksRead ||
        trailerTotalUncompressed !== totalUncompressed
      ) {
        complete = false;
        addWarning(
          warnings,
          `Capture trailer counts do not match the recovered data (${packets.length} packets, ${chunksRead} chunks); recovered verified chunks only.`,
        );
      }
      if (cursor !== data.length) {
        addWarning(warnings, "Capture file has unexpected trailing bytes after the trailer.");
      }
    }
  }

  return {
    format: CAPTURE_ARCHIVE_FORMAT,
    exportedAt: header.exportedAt,
    generator: header.generator,
    sessions: header.sessions,
    packets,
    warnings,
    complete,
  };
}
