import { isRecord } from "@shared/validation/guards";
import { CaptureFileError, MAX_RECORD_META_BYTES } from "./captureFileTypes";

const TYPE_KEY = "__cheeseType";

function encodeStructuredValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (depth > 128) return "[MaxDepth]";
  if (value === null) return null;
  const kind = typeof value;
  if (kind === "string" || kind === "boolean") return value;
  if (kind === "number") {
    if (Number.isNaN(value)) return { [TYPE_KEY]: "number", value: "NaN" };
    if (value === Number.POSITIVE_INFINITY) return { [TYPE_KEY]: "number", value: "Infinity" };
    if (value === Number.NEGATIVE_INFINITY) return { [TYPE_KEY]: "number", value: "-Infinity" };
    if (Object.is(value, -0)) return { [TYPE_KEY]: "number", value: "-0" };
    return value;
  }
  if (typeof value === "bigint") return { [TYPE_KEY]: "bigint", value: value.toString() };
  if (kind === "undefined") return { [TYPE_KEY]: "undefined" };
  if (kind !== "object") return String(value);

  const object = value as object;
  if (seen.has(object)) return "[Circular]";
  seen.add(object);
  try {
    if (value instanceof Uint8Array) {
      return {
        [TYPE_KEY]: "bytes",
        value: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64"),
      };
    }
    if (value instanceof ArrayBuffer) {
      return { [TYPE_KEY]: "bytes", value: Buffer.from(value).toString("base64") };
    }
    if (value instanceof Date) return { [TYPE_KEY]: "date", value: value.toISOString() };
    if (value instanceof Map) {
      return {
        [TYPE_KEY]: "map",
        entries: [...value.entries()].map(([key, entry]) => [
          encodeStructuredValue(key, seen, depth + 1),
          encodeStructuredValue(entry, seen, depth + 1),
        ]),
      };
    }
    if (value instanceof Set) {
      return {
        [TYPE_KEY]: "set",
        values: [...value.values()].map((entry) => encodeStructuredValue(entry, seen, depth + 1)),
      };
    }
    if (Array.isArray(value)) {
      return value.map((entry) => encodeStructuredValue(entry, seen, depth + 1));
    }
    const record = value as Record<string, unknown>;
    if (Object.hasOwn(record, TYPE_KEY)) {
      return {
        [TYPE_KEY]: "object",
        entries: Object.entries(record).map(([key, entry]) => [
          key,
          encodeStructuredValue(entry, seen, depth + 1),
        ]),
      };
    }
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      Object.defineProperty(result, key, {
        value: encodeStructuredValue(entry, seen, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  } finally {
    seen.delete(object);
  }
}

function decodeStructuredValue(value: unknown, depth: number): unknown {
  if (depth > 128) throw new CaptureFileError("Decoded packet data is nested too deeply.");
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => decodeStructuredValue(entry, depth + 1));
  if (!isRecord(value)) return value;
  if (typeof value[TYPE_KEY] !== "string") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      Object.defineProperty(result, key, {
        value: decodeStructuredValue(entry, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  }

  const tag = value[TYPE_KEY];
  if (tag === "bigint") {
    if (
      typeof value.value !== "string" ||
      !/^-?\d+$/.test(value.value) ||
      value.value.length > 2048
    ) {
      throw new CaptureFileError("Decoded packet data contains an invalid bigint.");
    }
    return BigInt(value.value);
  }
  if (tag === "bytes") {
    if (typeof value.value !== "string" || value.value.length > MAX_RECORD_META_BYTES * 2) {
      throw new CaptureFileError("Decoded packet data contains invalid bytes.");
    }
    return Buffer.from(value.value, "base64");
  }
  if (tag === "number") {
    if (value.value === "NaN") return Number.NaN;
    if (value.value === "Infinity") return Number.POSITIVE_INFINITY;
    if (value.value === "-Infinity") return Number.NEGATIVE_INFINITY;
    if (value.value === "-0") return -0;
    throw new CaptureFileError("Decoded packet data contains an invalid number.");
  }
  if (tag === "undefined") return undefined;
  if (tag === "date") {
    if (typeof value.value !== "string")
      throw new CaptureFileError("Decoded packet data contains an invalid date.");
    const date = new Date(value.value);
    if (Number.isNaN(date.getTime()))
      throw new CaptureFileError("Decoded packet data contains an invalid date.");
    return date;
  }
  if (tag === "map") {
    if (!Array.isArray(value.entries))
      throw new CaptureFileError("Decoded packet data contains an invalid map.");
    return new Map(
      value.entries.map((pair) => {
        if (!Array.isArray(pair) || pair.length !== 2) {
          throw new CaptureFileError("Decoded packet data contains an invalid map entry.");
        }
        return [
          decodeStructuredValue(pair[0], depth + 1),
          decodeStructuredValue(pair[1], depth + 1),
        ];
      }),
    );
  }
  if (tag === "set") {
    if (!Array.isArray(value.values))
      throw new CaptureFileError("Decoded packet data contains an invalid set.");
    return new Set(value.values.map((entry) => decodeStructuredValue(entry, depth + 1)));
  }
  if (tag === "object") {
    if (!Array.isArray(value.entries))
      throw new CaptureFileError("Decoded packet data contains an invalid object.");
    const result: Record<string, unknown> = {};
    for (const pair of value.entries) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string") {
        throw new CaptureFileError("Decoded packet data contains an invalid object entry.");
      }
      Object.defineProperty(result, pair[0], {
        value: decodeStructuredValue(pair[1], depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return result;
  }
  throw new CaptureFileError("Decoded packet data uses an unknown value type.");
}

/** Encode decoded packet data into a JSON-safe tagged structure. */
export function encodeCaptureData(value: unknown): unknown {
  return encodeStructuredValue(value, new WeakSet(), 0);
}

/** Reverse {@link encodeCaptureData}; throws CaptureFileError on invalid tags. */
export function decodeCaptureData(value: unknown): unknown {
  return decodeStructuredValue(value, 0);
}
