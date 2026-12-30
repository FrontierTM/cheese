const NBT_TAG_TYPES = new Set([
  "end",
  "byte",
  "short",
  "int",
  "long",
  "float",
  "double",
  "byteArray",
  "shortArray",
  "intArray",
  "longArray",
  "string",
  "list",
  "compound",
]);

export function isNbtTag(value: unknown): value is { type: string; value: unknown } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.type === "string" &&
    NBT_TAG_TYPES.has(record.type) &&
    Object.hasOwn(record, "value")
  );
}

/**
 * Convert prismarine-nbt anonymous tags into plain JS data. This matches the
 * shape Minecraft's NBT component codec produces for 1.20.3+ text fields.
 */
export function simplifyNbtValue(value: unknown, depth = 0): unknown {
  if (depth > 64) return null;
  if (Array.isArray(value)) return value.map((entry) => simplifyNbtValue(entry, depth + 1));
  if (!isNbtTag(value)) {
    if (!value || typeof value !== "object") return value;
    if (value instanceof Map) {
      const result: Record<string, unknown> = {};
      for (const [key, entry] of value) {
        result[String(key)] = simplifyNbtValue(entry, depth + 1);
      }
      return result;
    }
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      result[key] = simplifyNbtValue(entry, depth + 1);
    }
    return result;
  }

  const tag = value as { type: string; value: unknown };
  switch (tag.type) {
    case "end":
      return null;
    case "compound": {
      const raw = tag.value;
      if (!raw || typeof raw !== "object") return {};
      const entries =
        raw instanceof Map ? [...raw.entries()] : Object.entries(raw as Record<string, unknown>);
      const result: Record<string, unknown> = {};
      for (const [key, entry] of entries) {
        result[String(key)] = simplifyNbtValue(entry, depth + 1);
      }
      return result;
    }
    case "list": {
      const raw = tag.value;
      if (Array.isArray(raw)) return raw.map((entry) => simplifyNbtValue(entry, depth + 1));
      if (raw && typeof raw === "object" && "value" in raw) {
        const entries = (raw as { value?: unknown }).value;
        if (Array.isArray(entries)) {
          return entries.map((entry) => simplifyNbtValue(entry, depth + 1));
        }
        if (entries && typeof entries === "object" && isNbtTag(entries)) {
          return [simplifyNbtValue(entries, depth + 1)];
        }
      }
      return [];
    }
    case "string":
      return typeof tag.value === "string" ? tag.value : String(tag.value ?? "");
    default:
      return simplifyNbtValue(tag.value, depth + 1);
  }
}
