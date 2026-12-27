export const CAPTURE_FILE_MAGIC = Buffer.from("CHSCAP01", "ascii");
export const CAPTURE_CHUNK_MAGIC = Buffer.from("CHK1", "ascii");
export const CAPTURE_TRAILER_MAGIC = Buffer.from("CHSEND01", "ascii");
export const CAPTURE_FILE_CONTAINER_VERSION = 1;

export const CAPTURE_CHUNK_MAX_PACKETS = 128;
export const CAPTURE_CHUNK_TARGET_BYTES = 2 * 1024 * 1024;

export const HEADER_PREFIX_BYTES = 16;
export const CHUNK_HEADER_BYTES = 16;
export const TRAILER_BYTES = 20;
export const MAX_HEADER_BYTES = 4 * 1024 * 1024;

export function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value >>> 0, 0);
  return buffer;
}
