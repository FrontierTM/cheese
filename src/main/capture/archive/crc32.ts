import { buf as crc32Buffer } from "crc-32";

/** Standard IEEE 802.3 CRC-32 over a byte buffer, as an unsigned 32-bit integer. */
export function crc32(data: Uint8Array): number {
  return crc32Buffer(data) >>> 0;
}
