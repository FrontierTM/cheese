import type { ByteRange } from "@shared/contracts/models";

export const BYTES_PER_ROW = 16;
export const GROUP_SIZE = 4;
export const ROW_HEIGHT = 24;
export const OVERSCAN = 12;
export const ASCII_FALLBACK = "\u00b7";
export const HEX_BYTES = Array.from({ length: 256 }, (_, value) =>
  value.toString(16).padStart(2, "0"),
);

export type ParsedPayload =
  { status: "empty" } | { status: "invalid" } | { status: "ready"; byteLength: number };

export function parseRawHex(rawHex: string): ParsedPayload {
  if (rawHex.length === 0) return { status: "empty" };
  if (rawHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(rawHex)) {
    return { status: "invalid" };
  }
  return { status: "ready", byteLength: rawHex.length / 2 };
}

function hexNibble(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  return 0;
}

export function readByte(rawHex: string, byteIndex: number): number {
  const offset = byteIndex * 2;
  const high = hexNibble(rawHex.charCodeAt(offset));
  const low = hexNibble(rawHex.charCodeAt(offset + 1));
  return (high << 4) | low;
}

/**
 * Builds a 16-bit mask of columns covered by any match in this row. Ranges are
 * sorted by contract, so binary search finds the first range that can overlap.
 */
export function rowMatchMask(
  matches: readonly ByteRange[] | undefined,
  rowStart: number,
  rowByteCount: number,
): number {
  if (!matches || matches.length === 0 || rowByteCount <= 0) return 0;
  const rowEnd = rowStart + rowByteCount;

  let low = 0;
  let high = matches.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const range = matches[mid];
    if (range && range.end <= rowStart) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  let mask = 0;
  for (let index = low; index < matches.length; index++) {
    const range = matches[index];
    if (!range || range.start >= rowEnd) break;
    if (range.end <= range.start) continue;
    const from = Math.max(range.start, rowStart) - rowStart;
    const to = Math.min(range.end, rowEnd) - rowStart;
    for (let column = from; column < to; column++) {
      mask |= 1 << column;
    }
  }
  return mask;
}

export interface RowCell {
  byteIndex: number;
  hex: string;
  ascii: string;
  isMatch: boolean;
  isActive: boolean;
  isHovered: boolean;
  isHoverPeer: boolean;
  isLinked: boolean;
  isLinkedPinned: boolean;
}

export function cellClassName(base: string, cell: RowCell): string {
  let className = base;
  if (cell.isMatch) className += " is-match";
  if (cell.isLinked)
    className += cell.isLinkedPinned ? " is-linked is-linked-pinned" : " is-linked";
  if (cell.isActive) className += " is-active";
  return className;
}

export function cellTitle(cell: RowCell): string | undefined {
  if (cell.isActive) return "Active search match";
  if (cell.isMatch) return "Search match";
  return undefined;
}
