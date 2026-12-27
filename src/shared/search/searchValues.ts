import type {
  PacketDirection,
  PacketProvenanceKind,
  ProtocolState,
} from "@shared/contracts/models";
import { distance as levenshteinDistance } from "fastest-levenshtein";
import {
  type HexByteToken,
  type HexPatternSpec,
  type NumberRange,
  QUALIFIER_KEYS,
  type TextScope,
} from "./searchTypes";

export const DIRECTION_VALUES: Record<string, PacketDirection> = {
  in: "incoming",
  incoming: "incoming",
  down: "incoming",
  s2c: "incoming",
  server: "incoming",
  servertoclient: "incoming",
  out: "outgoing",
  outgoing: "outgoing",
  up: "outgoing",
  c2s: "outgoing",
  client: "outgoing",
  clienttoserver: "outgoing",
};

export const STATE_VALUES: Record<string, ProtocolState> = {
  handshaking: "handshaking",
  handshake: "handshaking",
  status: "status",
  login: "login",
  configuration: "configuration",
  config: "configuration",
  play: "play",
};

export const ORIGIN_VALUES: Record<string, PacketProvenanceKind[]> = {
  relayed: ["relayed"],
  direct: ["relayed"],
  generated: ["proxy_generated"],
  proxy_generated: ["proxy_generated"],
  rewritten: ["proxy_rewritten"],
  proxy_rewritten: ["proxy_rewritten"],
  proxy: ["proxy_generated", "proxy_rewritten"],
};

export const SCOPE_VALUES: Record<string, TextScope | "all"> = {
  meta: "meta",
  metadata: "meta",
  strings: "strings",
  string: "strings",
  json: "json",
  hex: "hex",
  all: "all",
  everything: "all",
  any: "all",
};

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export function suggestQualifier(raw: string): string | undefined {
  const needle = raw.toLowerCase();
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of QUALIFIER_KEYS) {
    const distance = levenshteinDistance(needle, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best !== undefined && bestDistance > 0 && bestDistance <= 2 ? best : undefined;
}

export function parseByteQuantity(
  raw: string,
): { ok: true; bytes: number } | { ok: false; message: string } {
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*(b|kb|k|kib|mb|m|mib|gb|g|gib)?$/i.exec(raw.trim());
  if (!match) return { ok: false, message: `“${raw}” is not a size.` };
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return { ok: false, message: `“${raw}” is not a size.` };
  const unit = (match[2] ?? "b").toLowerCase();
  const multiplier =
    unit === "kb" || unit === "k" || unit === "kib"
      ? 1024
      : unit === "mb" || unit === "m" || unit === "mib"
        ? 1024 * 1024
        : unit === "gb" || unit === "g" || unit === "gib"
          ? 1024 * 1024 * 1024
          : 1;
  return { ok: true, bytes: Math.round(amount * multiplier) };
}

export const SIZE_MESSAGE = "Expected a size like >1kb, <64b, 64..512, or 1kb..4mb.";

export function parseSizeRanges(
  raw: string,
): { ok: true; ranges: NumberRange[] } | { ok: false; message: string } {
  const ranges: NumberRange[] = [];
  for (const part of raw.split(",")) {
    const text = part.trim();
    if (!text) return { ok: false, message: SIZE_MESSAGE };
    const rangeMatch = /^(.+?)\s*\.\.\s*(.+)$/.exec(text);
    if (rangeMatch) {
      const from = parseByteQuantity(rangeMatch[1] ?? "");
      if (!from.ok) return { ok: false, message: SIZE_MESSAGE };
      const upperRaw = (rangeMatch[2] ?? "").trim();
      let max = MAX_SAFE;
      if (upperRaw !== "*" && upperRaw !== "") {
        const to = parseByteQuantity(upperRaw);
        if (!to.ok) return { ok: false, message: SIZE_MESSAGE };
        max = to.bytes;
      }
      if (from.bytes > max)
        return { ok: false, message: "Size range start must be smaller than its end." };
      ranges.push({ min: from.bytes, max });
      continue;
    }
    const comparatorMatch = /^(>=|<=|>|<)?\s*(.+)$/.exec(text);
    const operator = comparatorMatch?.[1] ?? "";
    const quantity = parseByteQuantity(comparatorMatch?.[2] ?? "");
    if (!quantity.ok) return { ok: false, message: SIZE_MESSAGE };
    const bytes = quantity.bytes;
    switch (operator) {
      case ">":
        ranges.push({ min: bytes + 1, max: MAX_SAFE });
        break;
      case ">=":
        ranges.push({ min: bytes, max: MAX_SAFE });
        break;
      case "<":
        if (bytes <= 0) return { ok: false, message: "Size must be at least 0 bytes." };
        ranges.push({ min: 0, max: bytes - 1 });
        break;
      case "<=":
        ranges.push({ min: 0, max: bytes });
        break;
      default:
        ranges.push({ min: bytes, max: bytes });
        break;
    }
  }
  return ranges.length > 0 ? { ok: true, ranges } : { ok: false, message: SIZE_MESSAGE };
}

export function parseIdValue(raw: string): { ok: true; value: number } | { ok: false } {
  const text = raw.trim();
  if (/^0x[0-9a-f]+$/i.test(text)) return { ok: true, value: Number.parseInt(text.slice(2), 16) };
  if (/^[0-9]+$/.test(text)) return { ok: true, value: Number.parseInt(text, 10) };
  if (/^[0-9a-f]+$/i.test(text)) return { ok: true, value: Number.parseInt(text, 16) };
  return { ok: false };
}

export const ID_MESSAGE = "Expected a packet id like 0x1A or 39, or a range like 0x00..0x10.";
export const SESSION_MESSAGE = "Expected a session number (3) or range (1..4).";

export function parseNumericRanges(
  raw: string,
  parseValue: (text: string) => number | null,
  message: string,
): { ok: true; ranges: NumberRange[] } | { ok: false; message: string } {
  const ranges: NumberRange[] = [];
  for (const part of raw.split(",")) {
    const text = part.trim();
    if (!text) return { ok: false, message };
    const rangeMatch = /^(.+?)\s*\.\.\s*(.+)$/.exec(text);
    if (rangeMatch) {
      const min = parseValue((rangeMatch[1] ?? "").trim());
      const maxText = (rangeMatch[2] ?? "").trim();
      const max = maxText === "*" ? MAX_SAFE : parseValue(maxText);
      if (min === null || max === null) return { ok: false, message };
      if (min > max) return { ok: false, message };
      ranges.push({ min, max });
      continue;
    }
    const value = parseValue(text);
    if (value === null) return { ok: false, message };
    ranges.push({ min: value, max: value });
  }
  return ranges.length > 0 ? { ok: true, ranges } : { ok: false, message };
}

export function parseSessionValue(text: string): number | null {
  if (!/^[0-9]+$/.test(text.trim())) return null;
  const value = Number.parseInt(text.trim(), 10);
  return Number.isSafeInteger(value) ? value : null;
}

export interface HexPatternParseResult {
  ok: boolean;
  pattern?: HexPatternSpec;
  message?: string;
}

/** Parse space-separated hex tokens such as `1a 02 ?? 0x?f 1a02` into byte tokens. */
export function parseHexBytes(source: string): HexPatternParseResult {
  const parts = source.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { ok: false, message: "Add hex bytes like 1a 02 ?? ff." };
  }
  const bytes: HexByteToken[] = [];
  for (const part of parts) {
    const cleaned = /^0x/i.test(part) ? part.slice(2) : part;
    if (!/^[0-9a-fA-F?]+$/.test(cleaned)) {
      return {
        ok: false,
        message: `“${part}” is not a hex byte. Use pairs like 1a, 0x1a, ??, or a? and separate bytes with spaces.`,
      };
    }
    if (cleaned.length % 2 !== 0) {
      return {
        ok: false,
        message: `Hex patterns need two digits per byte (got “${part}”); use ?? for a wildcard byte.`,
      };
    }
    for (let index = 0; index < cleaned.length; index += 2) {
      const high = cleaned[index] ?? "?";
      const low = cleaned[index + 1] ?? "?";
      let value = 0;
      let mask = 0;
      if (high !== "?") {
        value |= Number.parseInt(high, 16) << 4;
        mask |= 0xf0;
      }
      if (low !== "?") {
        value |= Number.parseInt(low, 16);
        mask |= 0x0f;
      }
      bytes.push({ value, mask });
    }
  }
  if (bytes.length === 0) return { ok: false, message: "Add hex bytes like 1a 02 ?? ff." };
  return { ok: true, pattern: { type: "bytes", bytes, source } };
}

/** True when a whitespace-delimited token can continue a bare hex pattern. */
export function looksLikeHexToken(token: string): boolean {
  if (!/^(?:0x)?[0-9a-fA-F?]+$/i.test(token)) return false;
  const cleaned = /^0x/i.test(token) ? token.slice(2) : token;
  return cleaned.length > 0;
}
