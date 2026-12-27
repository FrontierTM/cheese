import { isRecord } from "@shared/validation/guards";

const TAG = "$cheese";

/**
 * NMP decodes 64-bit integers as array subclasses whose valueOf() is a BigInt
 * (protodef Long). Present them to scripts as real BigInts so arithmetic and
 * comparisons behave like JavaScript numbers of arbitrary precision.
 */
function readLongBigInt(value: unknown): bigint | null {
  if (!Array.isArray(value)) return null;
  try {
    const primitive = (value as { valueOf(): unknown }).valueOf();
    return typeof primitive === "bigint" ? primitive : null;
  } catch {
    return null;
  }
}

function tagValue(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return { [TAG]: "bigint", v: value.toString() };
  const longValue = readLongBigInt(value);
  if (longValue !== null) return { [TAG]: "bigint", v: longValue.toString() };
  if (value instanceof Uint8Array) {
    return {
      [TAG]: "bytes",
      v: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("hex"),
    };
  }
  return value;
}

function reviveValue(_key: string, value: unknown): unknown {
  if (!isRecord(value) || typeof value[TAG] !== "string") return value;
  if (value[TAG] === "bigint" && typeof value.v === "string") {
    try {
      return BigInt(value.v);
    } catch {
      return value;
    }
  }
  if (value[TAG] === "bytes" && typeof value.v === "string") {
    return Buffer.from(value.v, "hex");
  }
  return value;
}

/**
 * Encode a host value as JSON that survives BigInt and byte payloads across the
 * VM boundary. The VM runtime mirrors this with its own reviver/replacer.
 */
export function encodeScriptValue(value: unknown): string {
  return JSON.stringify(value, tagValue) ?? "null";
}

export function decodeScriptValue<T = unknown>(json: string): T {
  return JSON.parse(json, reviveValue) as T;
}
