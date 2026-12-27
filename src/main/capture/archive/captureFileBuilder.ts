import { promisify } from "node:util";
import { deflateRaw } from "node:zlib";
import {
  CAPTURE_ARCHIVE_FORMAT,
  CAPTURE_GENERATOR,
  MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES,
  MAX_CAPTURE_IMPORT_PACKETS,
  MAX_CAPTURE_IMPORT_RAW_BYTES,
} from "@shared/contracts/captureFiles";
import { encodeCaptureData } from "./captureFileCodec";
import {
  CAPTURE_CHUNK_MAGIC,
  CAPTURE_CHUNK_MAX_PACKETS,
  CAPTURE_CHUNK_TARGET_BYTES,
  CAPTURE_FILE_CONTAINER_VERSION,
  CAPTURE_FILE_MAGIC,
  CAPTURE_TRAILER_MAGIC,
  MAX_HEADER_BYTES,
  uint32,
} from "./captureFileFormat";
import type { PacketMeta } from "./captureFileMetadata";
import {
  type BuildCaptureFileInput,
  CaptureFileError,
  type CaptureFileHeader,
  MAX_RECORD_META_BYTES,
} from "./captureFileTypes";
import { crc32 } from "./crc32";

const deflateRawAsync = promisify(deflateRaw) as (
  buffer: Uint8Array,
  options?: { level?: number; maxOutputLength?: number },
) => Promise<Buffer>;

interface BuiltChunk {
  compressed: Buffer;
  rawLength: number;
  checksum: number;
}

/**
 * Build a compressed, checksummed `.cheese` archive. The container is a small
 * header plus independently deflated chunks of typed packet records and a
 * fixed trailer, so a truncated file can recover every complete chunk.
 */
export async function buildCaptureFile(input: BuildCaptureFileInput): Promise<Buffer> {
  if (input.packets.length > MAX_CAPTURE_IMPORT_PACKETS) {
    throw new CaptureFileError(
      `Cheese can store at most ${MAX_CAPTURE_IMPORT_PACKETS.toLocaleString()} packets in one capture archive.`,
      "capture_too_large",
    );
  }
  const builtChunks: BuiltChunk[] = [];
  let currentParts: Buffer[] = [];
  let currentPackets = 0;
  let currentCompressedSize = 0;
  let totalRawBytes = 0;

  const flushChunk = async () => {
    if (currentPackets === 0) return;
    const chunk = Buffer.concat([uint32(currentPackets), ...currentParts]);
    if (chunk.length > MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES) {
      throw new CaptureFileError(
        "One packet's decoded data is too large for a Cheese capture chunk.",
        "capture_too_large",
      );
    }
    const compressed = await deflateRawAsync(chunk, { level: 6 });
    builtChunks.push({
      compressed,
      rawLength: chunk.length,
      checksum: crc32(chunk),
    });
    currentParts = [];
    currentPackets = 0;
    currentCompressedSize = 0;
  };

  for (const packet of input.packets) {
    const metadataOnly = packet.metadataOnly === true;
    const raw = metadataOnly ? Buffer.alloc(0) : Buffer.from(packet.raw);
    if (!metadataOnly && raw.length !== packet.length) {
      throw new CaptureFileError(
        `Packet ${packet.name} has a length mismatch while exporting.`,
        "invalid_capture_file",
      );
    }
    totalRawBytes += raw.length;
    if (totalRawBytes > MAX_CAPTURE_IMPORT_RAW_BYTES) {
      throw new CaptureFileError(
        "Capture payloads exceed the 64 MiB archive limit.",
        "capture_too_large",
      );
    }
    const meta: PacketMeta = {
      sessionId: packet.sessionId,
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
      length: packet.length,
      timestamp: packet.timestamp,
      ...(metadataOnly ? { metadataOnly: true } : {}),
      data: metadataOnly ? null : encodeCaptureData(packet.data),
    };
    let metaBytes: Buffer;
    try {
      metaBytes = Buffer.from(JSON.stringify(meta), "utf8");
    } catch (error) {
      throw new CaptureFileError(
        `Packet ${packet.name} decoded data could not be serialized: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (metaBytes.length > MAX_RECORD_META_BYTES) {
      throw new CaptureFileError(
        `Packet ${packet.name} decoded data is too large for a Cheese capture.`,
        "capture_too_large",
      );
    }
    const recordSize = 4 + metaBytes.length + 4 + raw.length;
    if (recordSize > MAX_CAPTURE_CHUNK_UNCOMPRESSED_BYTES) {
      throw new CaptureFileError(
        `Packet ${packet.name} is too large for a Cheese capture chunk.`,
        "capture_too_large",
      );
    }
    if (
      currentPackets >= CAPTURE_CHUNK_MAX_PACKETS ||
      (currentPackets > 0 && currentCompressedSize + recordSize > CAPTURE_CHUNK_TARGET_BYTES)
    ) {
      await flushChunk();
    }
    const metaLength = uint32(metaBytes.length);
    const rawLength = uint32(raw.length);
    currentParts.push(metaLength, metaBytes, rawLength, raw);
    currentPackets += 1;
    currentCompressedSize += recordSize;
  }
  await flushChunk();

  if (builtChunks.length > 0xffffffff || input.packets.length > 0xffffffff) {
    throw new CaptureFileError("Capture is too large to export.", "capture_too_large");
  }
  const header: CaptureFileHeader = {
    format: CAPTURE_ARCHIVE_FORMAT,
    exportedAt: input.exportedAt,
    generator: input.generator ?? CAPTURE_GENERATOR,
    packetCount: input.packets.length,
    chunkCount: builtChunks.length,
    sessions: [...input.sessions],
  };
  const headerBytes = Buffer.from(JSON.stringify(header), "utf8");
  if (headerBytes.length > MAX_HEADER_BYTES) {
    throw new CaptureFileError(
      "Capture session metadata is too large to export.",
      "capture_too_large",
    );
  }

  const parts: Buffer[] = [
    CAPTURE_FILE_MAGIC,
    uint32(CAPTURE_FILE_CONTAINER_VERSION),
    uint32(headerBytes.length),
    headerBytes,
  ];
  let totalUncompressed = 0;
  for (const chunk of builtChunks) {
    if (chunk.compressed.length > 0xffffffff || chunk.rawLength > 0xffffffff) {
      throw new CaptureFileError("Capture chunk is too large.", "capture_too_large");
    }
    totalUncompressed += chunk.rawLength;
    parts.push(
      CAPTURE_CHUNK_MAGIC,
      uint32(chunk.compressed.length),
      uint32(chunk.rawLength),
      uint32(chunk.checksum),
      chunk.compressed,
    );
  }
  if (totalUncompressed > 0xffffffff) {
    throw new CaptureFileError("Capture is too large to export.", "capture_too_large");
  }
  parts.push(
    CAPTURE_TRAILER_MAGIC,
    uint32(input.packets.length),
    uint32(builtChunks.length),
    uint32(totalUncompressed),
  );
  return Buffer.concat(parts);
}
