import { CHEESE_VALUE_TAG, readProtodefLong } from "@shared/protocol/values";
import { isRecord } from "@shared/validation/guards";
import { MAX_INTERCEPT_JSON_LENGTH } from "./interceptTypes";

const TAG = CHEESE_VALUE_TAG;
const MAX_BIGINT_DIGITS = 2048;
const MAX_JSON_DEPTH = 64;

export type InterceptJsonReadResult = { ok: true; value: unknown } | { ok: false; error: string };

function bytesToHex(value: Uint8Array): string {
  let hex = "";
  for (let index = 0; index < value.length; index += 1) {
    hex += (value[index] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

function bytesFromHex(hex: string): Uint8Array {
  if (typeof Buffer !== "undefined") return Buffer.from(hex, "hex");
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function tagDeep(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (depth > MAX_JSON_DEPTH) throw new Error("Packet data is nested too deeply.");
  if (typeof value === "bigint") return { [TAG]: "bigint", v: value.toString() };
  const longValue = readProtodefLong(value);
  if (longValue !== null) return { [TAG]: "bigint", v: longValue.toString() };
  if (value instanceof Uint8Array) {
    return { [TAG]: "bytes", v: bytesToHex(value) };
  }
  if (value === null || typeof value !== "object") {
    return typeof value === "function" || typeof value === "symbol" ? undefined : value;
  }
  if (seen.has(value)) throw new Error("Packet data contains a circular reference.");
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => {
        const tagged = tagDeep(entry, seen, depth + 1);
        return tagged === undefined ? null : tagged;
      });
    }
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const tagged = tagDeep(entry, seen, depth + 1);
      if (tagged === undefined) continue;
      Object.defineProperty(result, key, {
        value: tagged,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

function parseHexBytes(raw: string): string | null {
  const hex = raw.replace(/\s+/g, "").replace(/^0x/i, "");
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) return null;
  return hex.toLowerCase();
}

function reviveInterceptValue(_key: string, value: unknown): unknown {
  if (!isRecord(value) || typeof value[TAG] !== "string") return value;
  const tag = value[TAG];
  if (tag === "bigint") {
    const raw = typeof value.v === "string" ? value.v.trim() : "";
    if (!/^-?\d+$/.test(raw) || raw.length > MAX_BIGINT_DIGITS) {
      throw new Error('Invalid $cheese bigint: "v" must be an integer string.');
    }
    return BigInt(raw);
  }
  if (tag === "bytes") {
    const hex = typeof value.v === "string" ? parseHexBytes(value.v) : null;
    if (hex === null) {
      throw new Error('Invalid $cheese bytes: "v" must be an even-length hex string.');
    }
    return bytesFromHex(hex);
  }
  return value;
}

/**
 * Serialize decoded packet data as pretty JSON. BigInt/protodef Long values and
 * byte arrays become `{ "$cheese": "bigint" | "bytes", "v": ... }` so edits
 * round-trip without losing precision or binary fields.
 */
export function formatInterceptJson(data: unknown): string {
  const json = JSON.stringify(tagDeep(data, new WeakSet(), 0), null, 2);
  return json ?? "null";
}

/** Parse and revive editable packet JSON; returns a readable error on failure. */
export function readInterceptJson(text: string): InterceptJsonReadResult {
  if (typeof text !== "string") return { ok: false, error: "Packet data must be JSON text." };
  if (text.length > MAX_INTERCEPT_JSON_LENGTH) {
    return {
      ok: false,
      error: `Packet JSON must be at most ${Math.round(MAX_INTERCEPT_JSON_LENGTH / (1024 * 1024))} MB.`,
    };
  }
  if (!text.trim()) return { ok: false, error: "Packet data cannot be empty." };
  try {
    return { ok: true, value: JSON.parse(text, reviveInterceptValue) as unknown };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function coerceAtDepth(edited: unknown, original: unknown, depth: number): unknown {
  if (depth > MAX_JSON_DEPTH) return edited;
  if (edited instanceof Uint8Array) return edited;

  const originalLong = typeof original === "bigint" || readProtodefLong(original) !== null;
  if (originalLong) {
    if (typeof edited === "number" && Number.isInteger(edited)) return BigInt(edited);
    if (typeof edited === "string" && /^-?\d+$/.test(edited.trim())) return BigInt(edited.trim());
    return edited;
  }
  if (original instanceof Uint8Array && typeof edited === "string") {
    const hex = parseHexBytes(edited);
    if (hex !== null) return bytesFromHex(hex);
    return edited;
  }
  if (Array.isArray(original) && Array.isArray(edited)) {
    return edited.map((entry, index) => coerceAtDepth(entry, original[index], depth + 1));
  }
  if (isRecord(original) && isRecord(edited)) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(edited)) {
      Object.defineProperty(result, key, {
        value: coerceAtDepth(entry, original[key], depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  }
  return edited;
}

/**
 * Gently align edited values with the original decoded data: numeric values in
 * former BigInt/Long fields become BigInt, and hex strings in former byte
 * fields become bytes. Explicit `$cheese` tags are already revived before this.
 */
export function coerceInterceptData(edited: unknown, original: unknown): unknown {
  return coerceAtDepth(edited, original, 0);
}
