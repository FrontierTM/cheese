import {
  clampPreview,
  formatPreviewBuffer,
  formatPreviewNumber,
  formatPreviewString,
  ROW_PREVIEW_MAX_CHARS,
} from "./rowPreviewFormat";

export {
  formatRowPreviewHex,
  METADATA_ONLY_ROW_PREVIEW,
  ROW_PREVIEW_MAX_CHARS,
} from "./rowPreviewFormat";

const ROW_PREVIEW_MAX_DEPTH = 3;
const ROW_PREVIEW_MAX_ROOT_KEYS = 8;
const ROW_PREVIEW_MAX_OBJECT_KEYS = 4;
const ROW_PREVIEW_MAX_ARRAY_ITEMS = 3;
const ROW_PREVIEW_MAX_KEY_CHARS = 24;
const ROW_PREVIEW_MAX_ITEM_CHARS = 48;
const ROW_PREVIEW_MAX_PROPERTY_SCAN = 64;

interface PreviewEntry {
  key: string;
  value: unknown;
}

interface PreviewEntries {
  entries: PreviewEntry[];
  omitted: boolean;
}

function readProperty(record: Record<string, unknown>, key: string): unknown {
  try {
    return record[key];
  } catch {
    return "[unreadable]";
  }
}

function readArrayIndex(array: readonly unknown[], index: number): unknown {
  try {
    return array[index];
  } catch {
    return "[unreadable]";
  }
}

function isCodecMetadataObject(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof readProperty(record, "id") === "string" &&
    typeof readProperty(record, "label") === "string" &&
    typeof readProperty(record, "source") === "string" &&
    typeof readProperty(record, "status") === "string"
  );
}

function collectObjectEntries(
  record: Record<string, unknown>,
  maxEntries: number,
  skipCodecMetadata: boolean,
): PreviewEntries {
  const entries: PreviewEntry[] = [];
  let omitted = false;
  let scanned = 0;
  const skipCodec = skipCodecMetadata && isCodecMetadataObject(readProperty(record, "codec"));
  for (const key in record) {
    if (!Object.hasOwn(record, key)) continue;
    scanned += 1;
    if (scanned > ROW_PREVIEW_MAX_PROPERTY_SCAN) {
      omitted = true;
      break;
    }
    if (skipCodec && key === "codec") continue;
    const value = readProperty(record, key);
    if (value === undefined) continue;
    if (entries.length >= maxEntries) {
      omitted = true;
      break;
    }
    entries.push({ key, value });
  }
  return { entries, omitted };
}

function collectMapEntries(value: Map<unknown, unknown>, maxEntries: number): PreviewEntries {
  const entries: PreviewEntry[] = [];
  let omitted = false;
  let scanned = 0;
  for (const [key, entry] of value) {
    scanned += 1;
    if (scanned > ROW_PREVIEW_MAX_PROPERTY_SCAN) {
      omitted = true;
      break;
    }
    if (entry === undefined) continue;
    if (entries.length >= maxEntries) {
      omitted = true;
      break;
    }
    entries.push({ key: String(key), value: entry });
  }
  return { entries, omitted };
}

function collectSetValues(value: Set<unknown>): unknown[] {
  const values: unknown[] = [];
  for (const entry of value) {
    values.push(entry);
    if (values.length >= ROW_PREVIEW_MAX_ARRAY_ITEMS) break;
  }
  return values;
}

function summarizePreviewEntries(
  collected: PreviewEntries,
  depth: number,
  maxLen: number,
  seen: WeakSet<object>,
  valueCap: number,
): string {
  if (collected.entries.length === 0) return "{}";
  if (depth >= ROW_PREVIEW_MAX_DEPTH) return "{…}";
  let out = "{";
  let included = 0;
  for (let index = 0; index < collected.entries.length; index += 1) {
    const entry = collected.entries[index]!;
    const keyText = formatPreviewString(entry.key, ROW_PREVIEW_MAX_KEY_CHARS);
    const prefix = `${included > 0 ? "," : ""}${keyText}:`;
    // Reserve room for the closing brace plus a possible truncation marker.
    const remaining = maxLen - out.length - prefix.length - 3;
    if (remaining < 2) break;
    const valueText = summarizePreviewValue(
      entry.value,
      depth + 1,
      Math.min(remaining, valueCap),
      seen,
    );
    if (!valueText) break;
    out += prefix + valueText;
    included += 1;
  }
  if (included === 0) return maxLen >= 3 ? "{…}" : "…";
  if (collected.omitted || included < collected.entries.length) out += ",…";
  out += "}";
  return clampPreview(out, maxLen);
}

function summarizePreviewList(
  length: number,
  getItem: (index: number) => unknown,
  depth: number,
  maxLen: number,
  seen: WeakSet<object>,
  valueCap: number,
): string {
  if (length === 0) return "[]";
  if (depth >= ROW_PREVIEW_MAX_DEPTH) return "[…]";
  let out = "[";
  let included = 0;
  const limit = Math.min(length, ROW_PREVIEW_MAX_ARRAY_ITEMS);
  for (let index = 0; index < limit; index += 1) {
    const prefix = included > 0 ? "," : "";
    const remaining = maxLen - out.length - prefix.length - 3;
    if (remaining < 2) break;
    const itemText = summarizePreviewValue(
      getItem(index),
      depth + 1,
      Math.min(remaining, valueCap),
      seen,
    );
    if (!itemText) break;
    out += prefix + itemText;
    included += 1;
  }
  if (included === 0) return maxLen >= 3 ? "[…]" : "…";
  if (included < length) out += ",…";
  out += "]";
  return clampPreview(out, maxLen);
}

function summarizePreviewValue(
  value: unknown,
  depth: number,
  maxLen: number,
  seen: WeakSet<object>,
): string {
  if (maxLen <= 0) return "";
  if (value === null || value === undefined) return clampPreview("null", maxLen);
  switch (typeof value) {
    case "string":
      return clampPreview(formatPreviewString(value), maxLen);
    case "number":
      return clampPreview(formatPreviewNumber(value), maxLen);
    case "bigint":
      return clampPreview(JSON.stringify(value.toString()), maxLen);
    case "boolean":
      return value ? "true" : "false";
    case "symbol":
    case "function":
      return clampPreview(JSON.stringify(String(value)), maxLen);
    default:
      break;
  }

  const object = value as object;
  if (object instanceof Date) {
    const time = object.getTime();
    return clampPreview(
      JSON.stringify(Number.isNaN(time) ? "Invalid Date" : object.toISOString()),
      maxLen,
    );
  }
  if (ArrayBuffer.isView(object) || object instanceof ArrayBuffer) {
    return clampPreview(formatPreviewBuffer(object), maxLen);
  }
  if (seen.has(object)) return clampPreview(JSON.stringify("[Circular]"), maxLen);
  if (Array.isArray(object)) {
    if (object.length === 0) return "[]";
    if (depth >= ROW_PREVIEW_MAX_DEPTH) return "[…]";
    seen.add(object);
    return summarizePreviewList(
      object.length,
      (index) => readArrayIndex(object, index),
      depth,
      maxLen,
      seen,
      ROW_PREVIEW_MAX_ITEM_CHARS,
    );
  }
  if (object instanceof Map) {
    const collected = collectMapEntries(object, ROW_PREVIEW_MAX_OBJECT_KEYS);
    if (collected.entries.length === 0) return "{}";
    if (depth >= ROW_PREVIEW_MAX_DEPTH) return "{…}";
    seen.add(object);
    return summarizePreviewEntries(collected, depth, maxLen, seen, ROW_PREVIEW_MAX_ITEM_CHARS);
  }
  if (object instanceof Set) {
    if (object.size === 0) return "[]";
    if (depth >= ROW_PREVIEW_MAX_DEPTH) return "[…]";
    seen.add(object);
    const values = collectSetValues(object);
    return summarizePreviewList(
      object.size,
      (index) => values[index],
      depth,
      maxLen,
      seen,
      ROW_PREVIEW_MAX_ITEM_CHARS,
    );
  }
  // Skip codec metadata in previews; rows already carry the codec badge and detailed JSON has it.
  const collected = collectObjectEntries(
    object as Record<string, unknown>,
    ROW_PREVIEW_MAX_OBJECT_KEYS,
    true,
  );
  if (collected.entries.length === 0) return "{}";
  if (depth >= ROW_PREVIEW_MAX_DEPTH) return "{…}";
  seen.add(object);
  return summarizePreviewEntries(collected, depth, maxLen, seen, ROW_PREVIEW_MAX_ITEM_CHARS);
}

/**
 * Compact, single-line, JSON-style preview of a packet's decoded fields for the
 * Monitor row list. The walk is strictly bounded (depth, keys, array items,
 * string/buffer lengths and total characters) so it stays cheap on demand, and
 * it never throws into the packet path. Empty/fieldless data returns `"{}"`.
 */
export function formatRowPreview(data: unknown): string {
  try {
    if (data === undefined || data === null) return "{}";
    if (Array.isArray(data)) {
      if (data.length === 0) return "{}";
      const seen = new WeakSet<object>();
      seen.add(data);
      return summarizePreviewList(
        data.length,
        (index) => readArrayIndex(data, index),
        0,
        ROW_PREVIEW_MAX_CHARS,
        seen,
        ROW_PREVIEW_MAX_CHARS,
      );
    }
    if (data instanceof Map) {
      const collected = collectMapEntries(data, ROW_PREVIEW_MAX_ROOT_KEYS);
      if (collected.entries.length === 0) return "{}";
      const seen = new WeakSet<object>();
      seen.add(data);
      return summarizePreviewEntries(
        collected,
        0,
        ROW_PREVIEW_MAX_CHARS,
        seen,
        ROW_PREVIEW_MAX_CHARS,
      );
    }
    if (data instanceof Set) {
      if (data.size === 0) return "{}";
      const seen = new WeakSet<object>();
      seen.add(data);
      const values = collectSetValues(data);
      return summarizePreviewList(
        data.size,
        (index) => values[index],
        0,
        ROW_PREVIEW_MAX_CHARS,
        seen,
        ROW_PREVIEW_MAX_CHARS,
      );
    }
    if (
      typeof data === "object" &&
      !(data instanceof Date) &&
      !ArrayBuffer.isView(data) &&
      !(data instanceof ArrayBuffer)
    ) {
      const record = data as Record<string, unknown>;
      const collected = collectObjectEntries(record, ROW_PREVIEW_MAX_ROOT_KEYS, true);
      if (collected.entries.length === 0) return "{}";
      const seen = new WeakSet<object>();
      seen.add(data);
      return summarizePreviewEntries(
        collected,
        0,
        ROW_PREVIEW_MAX_CHARS,
        seen,
        ROW_PREVIEW_MAX_CHARS,
      );
    }
    return summarizePreviewValue(data, 0, ROW_PREVIEW_MAX_CHARS, new WeakSet<object>());
  } catch {
    return "{}";
  }
}
