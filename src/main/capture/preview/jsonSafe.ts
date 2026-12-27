function toHex(buffer: Buffer, maxBytes: number): { hex: string; truncated: boolean } {
  const end = Math.min(buffer.length, maxBytes);
  return {
    hex: buffer.subarray(0, end).toString("hex"),
    truncated: buffer.length > end,
  };
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value === undefined) return null;
  if (value === null || typeof value !== "object") return value;

  if (value instanceof Uint8Array) {
    const buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    const { hex, truncated } = toHex(buffer, 256);
    return `0x${hex}${truncated ? `… (${buffer.length} bytes)` : ""}`;
  }

  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? "Invalid Date" : value.toISOString();
  }
  if (ArrayBuffer.isView(value)) {
    return sanitizeValue(Buffer.from(value.buffer, value.byteOffset, value.byteLength), seen);
  }

  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (value instanceof Map) {
      const result: Record<string, unknown> = {};
      for (const [key, entry] of value) {
        result[String(key)] = sanitizeValue(entry, seen);
      }
      return result;
    }
    if (value instanceof Set) {
      return [...value].map((entry) => sanitizeValue(entry, seen));
    }
    if (Array.isArray(value)) {
      return value.map((entry) => sanitizeValue(entry, seen));
    }

    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      result[key] = sanitizeValue(entry, seen);
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

export function toJsonSafe(data: unknown): unknown {
  return sanitizeValue(data, new WeakSet());
}
