import type { Readable } from "node:stream";
import { fromBufferPromise, type Entry as ZipEntry } from "yauzl";
import { ZipFile } from "yazl";
import { crc32 } from "./crc32";

export const ZIP_MAX_ENTRIES = 64;
export const ZIP_MAX_NAME_LENGTH = 512;

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  /** Use raw deflate (default) or store uncompressed. */
  compress?: boolean;
}

export interface ZipWriteOptions {
  /** Timestamp recorded in DOS headers (defaults to now). */
  modifiedAt?: number;
  /** Deflate compression level (0-9). */
  level?: number;
}

export interface ZipReadOptions {
  /** Maximum uncompressed bytes for any single entry. */
  maxEntryBytes?: number;
  /** Maximum total uncompressed bytes across all entries. */
  maxTotalBytes?: number;
}

class ZipValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipValidationError";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateZipEntryName(name: string): void {
  if (!name || name.length > ZIP_MAX_NAME_LENGTH || name.includes("\0")) {
    throw new Error("ZIP entry name is invalid.");
  }
}

function validateZipEntry(entry: ZipEntry, seen: ReadonlySet<string>): void {
  const { fileName, uncompressedSize } = entry;
  validateZipEntryName(fileName);
  if (seen.has(fileName)) throw new Error(`ZIP archive contains duplicate entry ${fileName}.`);
  if (entry.isEncrypted()) throw new Error(`ZIP entry ${fileName} is encrypted.`);
  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    throw new Error(`ZIP entry ${fileName} uses an unsupported compression method.`);
  }
  if (uncompressedSize < 0 || !Number.isFinite(uncompressedSize)) {
    throw new Error(`ZIP entry ${fileName} has an invalid size.`);
  }
}

/**
 * Minimal deterministic ZIP writer for MCPR archives (UTF-8 names, no zip64,
 * no data descriptors). Supports stored and raw-deflated entries.
 */
export async function writeZip(
  entries: readonly ZipEntryInput[],
  options: ZipWriteOptions = {},
): Promise<Buffer> {
  if (entries.length === 0) throw new Error("A ZIP archive needs at least one entry.");
  if (entries.length > ZIP_MAX_ENTRIES) throw new Error("Too many ZIP entries.");

  const seen = new Set<string>();
  const mtime = new Date(options.modifiedAt ?? Date.now());
  const zip = new ZipFile();

  for (const entry of entries) {
    validateZipEntryName(entry.name);
    if (seen.has(entry.name)) throw new Error(`Duplicate ZIP entry: ${entry.name}`);
    seen.add(entry.name);

    const compress = entry.compress !== false;
    const entryOptions: {
      mtime: Date;
      forceDosTimestamp: boolean;
      compress?: boolean;
      compressionLevel?: number;
    } = { mtime, forceDosTimestamp: true };
    if (!compress) entryOptions.compress = false;
    else if (options.level !== undefined) entryOptions.compressionLevel = options.level;
    zip.addBuffer(Buffer.from(entry.data), entry.name, entryOptions);
  }

  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer | Uint8Array) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.end();
  });
}

async function readZipEntryData(
  reader: Awaited<ReturnType<typeof fromBufferPromise>>,
  entry: ZipEntry,
): Promise<Buffer> {
  const { fileName, uncompressedSize } = entry;
  let stream: Readable;
  try {
    stream = await reader.openReadStreamPromise(entry);
  } catch (error) {
    throw new ZipValidationError(
      `ZIP entry ${fileName} could not be decompressed: ${errorMessage(error)}`,
    );
  }

  const chunks: Buffer[] = [];
  let size = 0;
  let oversized = false;
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : chunk instanceof Uint8Array
          ? Buffer.from(chunk)
          : Buffer.from(String(chunk));
      size += buffer.length;
      if (size > uncompressedSize) {
        oversized = true;
        break;
      }
      chunks.push(buffer);
    }
  } catch (error) {
    throw new ZipValidationError(
      `ZIP entry ${fileName} could not be decompressed: ${errorMessage(error)}`,
    );
  }
  if (oversized) {
    throw new ZipValidationError(`ZIP entry ${fileName} has an inconsistent uncompressed size.`);
  }

  const data = Buffer.concat(chunks);
  if (data.length !== uncompressedSize) {
    throw new ZipValidationError(`ZIP entry ${fileName} has an inconsistent uncompressed size.`);
  }
  if (crc32(data) !== entry.crc32 >>> 0) {
    throw new ZipValidationError(`ZIP entry ${fileName} failed its CRC check.`);
  }
  return data;
}

/**
 * Minimal ZIP reader for MCPR archives: reads the central directory, supports
 * stored and raw-deflated entries, verifies CRC-32 and sizes, and rejects
 * encrypted/unsupported archives with readable errors.
 */
export async function readZip(
  data: Buffer,
  options: ZipReadOptions = {},
): Promise<Map<string, Buffer>> {
  const maxEntryBytes = options.maxEntryBytes ?? 128 * 1024 * 1024;
  const maxTotalBytes = options.maxTotalBytes ?? 256 * 1024 * 1024;
  if (data.length < 22) throw new Error("File is too small to be a ZIP archive.");

  let reader: Awaited<ReturnType<typeof fromBufferPromise>>;
  try {
    reader = await fromBufferPromise(data, {
      decodeStrings: true,
      // We enforce per-entry size limits and exact decompressed lengths while streaming.
      validateEntrySizes: false,
      strictFileNames: true,
    });
  } catch (error) {
    throw new Error(`File is not a valid ZIP archive: ${errorMessage(error)}`);
  }

  if (reader.entryCount > ZIP_MAX_ENTRIES) {
    reader.close();
    throw new Error("ZIP archive has too many entries.");
  }

  const entries = new Map<string, Buffer>();
  const seen = new Set<string>();
  let totalBytes = 0;
  try {
    for await (const entry of reader.eachEntry()) {
      validateZipEntry(entry, seen);
      seen.add(entry.fileName);
      if (entry.uncompressedSize > maxEntryBytes) {
        throw new Error(`ZIP entry ${entry.fileName} is too large to import.`);
      }
      totalBytes += entry.uncompressedSize;
      if (totalBytes > maxTotalBytes) {
        throw new Error("ZIP archive expands beyond the import limit.");
      }
      entries.set(entry.fileName, await readZipEntryData(reader, entry));
    }
  } finally {
    reader.close();
  }
  return entries;
}
