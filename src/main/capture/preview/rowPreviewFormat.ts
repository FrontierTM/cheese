/** Shared row-preview limits and scalar/buffer/hex formatting helpers. */
export const ROW_PREVIEW_MAX_CHARS = 160;

/** Row preview text for packets captured at the metadata-only detail level. */
export const METADATA_ONLY_ROW_PREVIEW = "metadata-only capture — payload not retained";

const ROW_PREVIEW_MAX_STRING_CHARS = 32;
const ROW_PREVIEW_MAX_BUFFER_BYTES = 8;

export function clampPreview(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return "…".slice(0, Math.max(0, maxLen));
  let cut = maxLen - 1;
  const code = text.charCodeAt(cut - 1);
  // Do not split a surrogate pair in half.
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}…`;
}

export function formatPreviewString(
  value: string,
  maxChars = ROW_PREVIEW_MAX_STRING_CHARS,
): string {
  let text = "";
  let count = 0;
  let truncated = false;
  for (const character of value) {
    if (count >= maxChars) {
      truncated = true;
      break;
    }
    text += character;
    count += 1;
  }
  const safe = `${text}${truncated ? "…" : ""}`.replace(/[\u2028\u2029]/g, " ");
  return JSON.stringify(safe);
}

export function formatPreviewNumber(value: number): string {
  if (Number.isNaN(value)) return "NaN";
  if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (Number.isInteger(value)) return String(value);
  const absolute = Math.abs(value);
  if (absolute !== 0 && absolute < 0.001) return value.toPrecision(3);
  const rounded = Number(value.toFixed(3));
  const text = String(rounded);
  return text.length <= 12 ? text : value.toPrecision(6);
}

export function formatPreviewBuffer(value: ArrayBufferView | ArrayBuffer): string {
  const buffer =
    value instanceof ArrayBuffer
      ? Buffer.from(value)
      : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  const byteCount = Math.min(buffer.length, ROW_PREVIEW_MAX_BUFFER_BYTES);
  const hex = buffer.subarray(0, byteCount).toString("hex");
  const suffix = buffer.length > byteCount ? `… (${buffer.length} bytes)` : "";
  return JSON.stringify(`0x${hex}${suffix}`);
}

/**
 * Bounded single-line hex preview of a raw payload for invalid packets.
 * Includes the `0x` prefix and truncates on a byte boundary within the row cap.
 */
export function formatRowPreviewHex(raw: Buffer, limit = ROW_PREVIEW_MAX_CHARS): string {
  const safeLimit = Math.max(3, limit);
  const maxBytes = Math.floor((safeLimit - 3) / 2);
  const bytes = Math.min(raw.length, maxBytes);
  const hex = raw.subarray(0, bytes).toString("hex");
  const truncated = raw.length > bytes;
  return `0x${hex}${truncated ? "…" : ""}`;
}
