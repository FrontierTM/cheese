import type { ByteRange, JsonMatch } from "@shared/contracts/models";
import type { StringMatcher } from "@shared/search";
import escapeStringRegexp from "escape-string-regexp";
import { getJsonLeaves, type SearchablePacket } from "./searchIndexes";

export interface CollectedJsonMatch {
  match: JsonMatch;
  order: number;
}

export interface RangeScan {
  count: number;
  ranges: ByteRange[];
  truncated: boolean;
}

export const EMPTY_SCAN: RangeScan = { count: 0, ranges: [], truncated: false };

/** Run a regex globally and return non-empty match spans as offsets into `text`. */
export function scanRegex(regex: RegExp, text: string, collect: boolean, cap: number): RangeScan {
  if (!text) return EMPTY_SCAN;
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const global = new RegExp(regex.source, flags);
  const ranges: ByteRange[] = [];
  let count = 0;
  let truncated = false;
  let match = global.exec(text);
  while (match !== null) {
    const length = match[0]?.length ?? 0;
    if (length === 0) {
      if (global.lastIndex >= text.length) break;
      global.lastIndex += 1;
    } else if (count >= cap) {
      truncated = true;
      break;
    } else {
      count += 1;
      if (collect) ranges.push({ start: match.index, end: match.index + length });
    }
    match = global.exec(text);
  }
  return { count, ranges, truncated };
}

/** Case-insensitive literal/regex matching over text; offsets are UTF-16 code units. */
export function scanText(
  text: string,
  matcher: StringMatcher,
  collect: boolean,
  cap: number,
): RangeScan {
  if (cap <= 0) return { count: 0, ranges: [], truncated: true };
  switch (matcher.type) {
    case "literal": {
      if (!matcher.value) return EMPTY_SCAN;
      return scanRegex(new RegExp(escapeStringRegexp(matcher.value), "gi"), text, collect, cap);
    }
    case "glob":
    case "regex":
      return scanRegex(matcher.regex, text, collect, cap);
  }
}

function scanBytes(
  raw: Buffer,
  size: number,
  collect: boolean,
  cap: number,
  matches: (rawIndex: number, index: number) => boolean,
): RangeScan {
  if (size === 0 || size > raw.length || cap <= 0) return EMPTY_SCAN;
  const ranges: ByteRange[] = [];
  let count = 0;
  let truncated = false;
  let offset = 0;
  const limit = raw.length - size;
  while (offset <= limit) {
    let matched = true;
    for (let index = 0; index < size; index += 1) {
      if (!matches(offset + index, index)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      if (count >= cap) {
        truncated = true;
        break;
      }
      count += 1;
      if (collect) ranges.push({ start: offset, end: offset + size });
      offset += size;
    } else {
      offset += 1;
    }
  }
  return { count, ranges, truncated };
}

export function scanByteTokens(
  raw: Buffer,
  tokens: readonly { value: number; mask: number }[],
  collect: boolean,
  cap: number,
): RangeScan {
  return scanBytes(raw, tokens.length, collect, cap, (rawIndex, index) => {
    const token = tokens[index]!;
    return token.mask === 0 || ((raw[rawIndex] ?? 0) & token.mask) === token.value;
  });
}

function foldAscii(byte: number): number {
  return byte >= 0x41 && byte <= 0x5a ? byte + 32 : byte;
}

/** Byte search for ASCII/UTF-8 text; ASCII letters match case-insensitively. */
export function scanHexText(raw: Buffer, text: string, collect: boolean, cap: number): RangeScan {
  const needle = Buffer.from(text, "utf8");
  return scanBytes(raw, needle.length, collect, cap, (rawIndex, index) => {
    return foldAscii(raw[rawIndex] ?? 0) === foldAscii(needle[index] ?? 0);
  });
}

export interface JsonScan {
  count: number;
  matches: CollectedJsonMatch[];
  truncated: boolean;
}

export function scanJson(
  packet: SearchablePacket,
  matcher: StringMatcher,
  collect: boolean,
  cap: number,
): JsonScan {
  const leaves = getJsonLeaves(packet);
  const matches: CollectedJsonMatch[] = [];
  let count = 0;
  let truncated = false;
  let remaining = cap;
  for (let index = 0; index < leaves.length; index += 1) {
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    const leaf = leaves[index]!;
    const scan = scanText(leaf.text, matcher, collect, remaining);
    if (scan.truncated) truncated = true;
    if (scan.count === 0) continue;
    count += scan.count;
    remaining -= scan.count;
    if (collect) {
      for (const range of scan.ranges) {
        matches.push({
          match: { path: leaf.path, part: leaf.part, start: range.start, end: range.end },
          order: leaf.order,
        });
      }
    }
    if (remaining <= 0 && index < leaves.length - 1) truncated = true;
  }
  return { count, matches, truncated };
}
